// wiser-native-daemon: persistent native helper daemon providing instantaneous sub-15ms text insertion,
// accessibility reading, and system interaction over a UNIX domain socket (/tmp/wiser-daemon.sock).
//
// JSON-RPC 2.0 Methods:
//   "ping": responds {"status":"pong","version":"1.0.0","pid":...}
//   "text.insert": params { "text": String, "targetPid": Int?, "deliveryStrategy": String? }
//     - Tier 1: Direct AX injection (kAXSelectedTextAttribute) on focused element if settable.
//     - Tier 2: adapted from OpenWhispr's macos-fast-paste.swift (MIT, see THIRD_PARTY_NOTICES.md):
//       * Chromium apps: unicode chunk typing (max 20 chars per chunk via CGEventPostToPid)
//       * Otherwise: NSPasteboardItemDataProvider promise provider + synthetic ⌘V with immediate restore upon read receipt
//   "text.read": returns focused element text and window title via AXUIElement

import Foundation
import AppKit
import ApplicationServices
import Carbon.HIToolbox
import Darwin

let socketPath = "/tmp/wiser-daemon.sock"

func cleanupAndExit(code: Int32 = 0) -> Never {
    unlink(socketPath)
    exit(code)
}

// MARK: - Input Source & Keyboard Layout

let commandModifierState = UInt32(cmdKey) >> 8

func keyboardLayoutData(from inputSource: TISInputSource?) -> Data? {
    guard let inputSource = inputSource,
          let layoutDataPointer = TISGetInputSourceProperty(inputSource, kTISPropertyUnicodeKeyLayoutData) else {
        return nil
    }
    return Unmanaged<CFData>.fromOpaque(layoutDataPointer).takeUnretainedValue() as Data
}

func lookupVirtualKey(for character: String) -> CGKeyCode? {
    guard let layoutData = keyboardLayoutData(from: TISCopyCurrentKeyboardLayoutInputSource()?.takeRetainedValue())
        ?? keyboardLayoutData(from: TISCopyCurrentASCIICapableKeyboardLayoutInputSource()?.takeRetainedValue()) else {
        return nil
    }

    return layoutData.withUnsafeBytes { rawBuffer in
        guard let baseAddress = rawBuffer.baseAddress else { return nil }
        let keyboardLayout = baseAddress.assumingMemoryBound(to: UCKeyboardLayout.self)
        var deadKeyState: UInt32 = 0
        var actualStringLength = 0
        var unicodeString = [UniChar](repeating: 0, count: 4)

        for keyCode in 0..<128 {
            deadKeyState = 0
            let status = UCKeyTranslate(
                keyboardLayout,
                UInt16(keyCode),
                UInt16(kUCKeyActionDisplay),
                commandModifierState,
                UInt32(LMGetKbdType()),
                OptionBits(kUCKeyTranslateNoDeadKeysBit),
                &deadKeyState,
                unicodeString.count,
                &actualStringLength,
                &unicodeString
            )
            if status == noErr,
               String(utf16CodeUnits: unicodeString, count: actualStringLength) == character {
                return CGKeyCode(keyCode)
            }
        }
        return nil
    }
}

func keyboardIsPlainLayout() -> Bool {
    guard let source = TISCopyCurrentKeyboardInputSource()?.takeRetainedValue(),
          let type = TISGetInputSourceProperty(source, kTISPropertyInputSourceType) else { return false }
    return Unmanaged<CFString>.fromOpaque(type).takeUnretainedValue() == kTISTypeKeyboardLayout
}

// MARK: - App Classification & Chunk Typing

let typedBrowsers: Set<String> = [
    "com.google.Chrome", "org.chromium.Chromium", "com.brave.Browser", "com.microsoft.edgemac",
    "company.thebrowser.Browser", "company.thebrowser.dia", "com.vivaldi.Vivaldi",
    "com.operasoftware.Opera", "ai.perplexity.comet"
]

func isChromiumOrElectron(pid: pid_t) -> Bool {
    guard let app = NSRunningApplication(processIdentifier: pid) else { return false }
    let bundleId = app.bundleIdentifier ?? ""
    if typedBrowsers.contains(bundleId) || typedBrowsers.contains(where: { bundleId.hasPrefix($0 + ".") }) {
        return true
    }
    let lower = bundleId.lowercased()
    if lower.contains("chrome") || lower.contains("chromium") || lower.contains("brave") || lower.contains("arc") || lower.contains("electron") {
        return true
    }
    if let bundleURL = app.bundleURL {
        let framework = bundleURL.appendingPathComponent("Contents/Frameworks/Electron Framework.framework").path
        if FileManager.default.fileExists(atPath: framework) {
            return true
        }
    }
    return false
}

let maxTypedLength = 2000
let maxChunkLength = 20

func typingChunks(for text: String) -> [[UniChar]]? {
    guard !text.isEmpty, text.utf16.count <= maxTypedLength,
          !text.contains(where: \.isNewline),
          !text.unicodeScalars.contains(where: { $0.properties.generalCategory == .control }) else {
        return nil
    }
    var chunks: [[Character]] = []
    var chunkLength = 0
    for character in text {
        if chunks.isEmpty || chunkLength + character.utf16.count > maxChunkLength {
            chunks.append([])
            chunkLength = 0
        }
        chunks[chunks.count - 1].append(character)
        chunkLength += character.utf16.count
    }
    if chunks.count > 1, chunks[chunks.count - 1].count == 1, chunks[chunks.count - 2].count > 1 {
        chunks[chunks.count - 1].insert(chunks[chunks.count - 2].removeLast(), at: 0)
    }
    return chunks.map { Array(String($0).utf16) }
}

func type(_ chunks: [[UniChar]], into pid: pid_t) -> Bool {
    for chunk in chunks {
        for keyDown in [true, false] {
            guard let event = CGEvent(keyboardEventSource: nil, virtualKey: 0, keyDown: keyDown) else {
                return false
            }
            event.flags = []
            event.keyboardSetUnicodeString(stringLength: chunk.count, unicodeString: chunk)
            event.postToPid(pid)
        }
        usleep(2000)
    }
    return true
}

// MARK: - Clipboard Snapshot & Promise Provider

let pasteSessionType = NSPasteboard.PasteboardType("app.wiser.paste-session")
let transientType = NSPasteboard.PasteboardType("org.nspasteboard.TransientType")

final class TranscriptPromise: NSObject, NSPasteboardItemDataProvider {
    let pasteboard: NSPasteboard
    let transcript: String
    let session: String
    let item = NSPasteboardItem()
    private(set) var changeCount: Int = 0
    private(set) var wasRead: Bool = false
    private var readAt: TimeInterval?

    init(pasteboard: NSPasteboard, transcript: String, session: String) {
        self.pasteboard = pasteboard
        self.transcript = transcript
        self.session = session
    }

    func write() -> Bool {
        changeCount = pasteboard.prepareForNewContents(with: .currentHostOnly)
        item.setData(Data(), forType: transientType)
        item.setData(Data(session.utf8), forType: pasteSessionType)
        item.setDataProvider(self, forTypes: [.string])
        return pasteboard.writeObjects([item])
    }

    func pasteboard(_ pasteboard: NSPasteboard?, item: NSPasteboardItem, provideDataForType type: NSPasteboard.PasteboardType) {
        item.setString(transcript, forType: type)
        wasRead = true
        if readAt == nil {
            readAt = ProcessInfo.processInfo.systemUptime
        }
    }

    func waitForRead(budgetMs: Int) -> Bool {
        let deadline = Date().addingTimeInterval(Double(budgetMs) / 1000.0)
        while !wasRead && pasteboard.changeCount == changeCount && Date() < deadline {
            RunLoop.current.run(mode: .default, before: Date(timeIntervalSinceNow: 0.005))
        }
        return wasRead
    }
}

final class ClipboardSnapshot {
    struct Item {
        var string: String?
        var data: [NSPasteboard.PasteboardType: Data]
    }
    var items: [Item] = []

    static func capture(from pb: NSPasteboard = .general) -> ClipboardSnapshot {
        let snapshot = ClipboardSnapshot()
        guard let pbItems = pb.pasteboardItems else { return snapshot }
        for pbItem in pbItems {
            var itemData: [NSPasteboard.PasteboardType: Data] = [:]
            for t in pbItem.types {
                if let d = pbItem.data(forType: t) {
                    itemData[t] = d
                }
            }
            snapshot.items.append(Item(string: pbItem.string(forType: .string), data: itemData))
        }
        return snapshot
    }

    func restore(to pb: NSPasteboard = .general, expectedChangeCount: Int) {
        guard pb.changeCount == expectedChangeCount else { return }
        pb.clearContents()
        if items.isEmpty { return }

        var newItems: [NSPasteboardItem] = []
        for item in items {
            let newItem = NSPasteboardItem()
            for (type, data) in item.data {
                newItem.setData(data, forType: type)
            }
            if let str = item.string, newItem.data(forType: .string) == nil {
                newItem.setString(str, forType: .string)
            }
            newItems.append(newItem)
        }
        pb.writeObjects(newItems)
    }
}

/// How the text went in: "pasteboard_promise" (the app took it, and their clipboard is back), "pasteboard_kept" (the app
/// took it, and Wiser's text stays on the clipboard: the caller puts theirs back once its whole run is done),
/// "pasteboard_unread" (the app hadn't taken it yet; Wiser's text is left on the clipboard), or nil when it couldn't
/// be pasted at all.
///
/// `keepOnClipboard`: Chromium reads the clipboard once to see what is on it and again to paste. Putting theirs back
/// on the first read (as this did) left their last copied text for the real paste: "fix the errors" put the user's
/// clipboard into their code (25 Nov). A caller typing a run of pieces keeps Wiser's on the clipboard throughout and
/// restores theirs once, at the end, after a pause (typeAtCursor.ts).
func tryPasteboardPromise(text: String, targetPid: pid_t?, keepOnClipboard: Bool = false) -> String? {
    let pb = NSPasteboard.general
    let snapshot = ClipboardSnapshot.capture(from: pb)
    let session = UUID().uuidString
    let promise = TranscriptPromise(pasteboard: pb, transcript: text, session: session)
    guard promise.write() else { return nil }
    let expectedChangeCount = promise.changeCount

    if let pid = targetPid, pid > 0,
       let app = NSRunningApplication(processIdentifier: pid),
       app != NSWorkspace.shared.frontmostApplication {
        app.activate(options: .activateIgnoringOtherApps)
        usleep(20000)
    }

    let vKeyCode = lookupVirtualKey(for: "v") ?? CGKeyCode(9)
    guard let keyDown = CGEvent(keyboardEventSource: nil, virtualKey: vKeyCode, keyDown: true),
          let keyUp = CGEvent(keyboardEventSource: nil, virtualKey: vKeyCode, keyDown: false) else {
        snapshot.restore(to: pb, expectedChangeCount: expectedChangeCount)
        return nil
    }

    keyDown.flags = .maskCommand
    keyUp.flags = .maskCommand

    keyDown.post(tap: .cgSessionEventTap)
    usleep(8000)
    keyUp.post(tap: .cgSessionEventTap)

    var readSuccess = promise.waitForRead(budgetMs: 400)
    // A busy editor (a web code editor mid-render) can take longer to act on ⌘V, and until it does, what it will
    // paste is whatever the clipboard holds then. So it gets longer, as long as nobody else has changed the clipboard.
    if !readSuccess && pb.changeCount == expectedChangeCount {
        readSuccess = promise.waitForRead(budgetMs: 2000)
    }
    if readSuccess && keepOnClipboard {
        // The text is on the clipboard now (the pasteboard keeps what a promise provided). A moment for the real paste
        // to follow the first look, so the next piece doesn't take this one's place before it lands.
        RunLoop.current.run(mode: .default, before: Date(timeIntervalSinceNow: 0.12))
        // As plain text from here on, not a promise: the provider goes when this returns, and the caller reads the
        // clipboard at the end of its run to tell whether the user copied something since (if not, theirs goes back).
        pb.clearContents()
        pb.setString(text, forType: .string)
        return "pasteboard_kept"
    }
    if readSuccess {
        snapshot.restore(to: pb, expectedChangeCount: expectedChangeCount)
    } else {
        // Never taken, so the ⌘V may still land. Their clipboard is NOT put back: that is what pasted their last copied
        // thing into their work (25 Nov: the restore came 50 ms after a 400 ms wait, before the editor got to the paste).
        // Wiser's text stays on it instead, plainly, so a late paste writes what Wiser meant to.
        promise.item.setString(text, forType: .string)
        return "pasteboard_unread"
    }
    return "pasteboard_promise"
}

// MARK: - Direct AX Injection & Read

let writableRoles: Set<String> = ["AXTextField", "AXTextArea", "AXComboBox", "AXSearchField"]

func tryAxInsert(text: String, pid: pid_t) -> Bool {
    guard pid > 0, NSRunningApplication(processIdentifier: pid) != nil else { return false }
    let app = AXUIElementCreateApplication(pid)
    AXUIElementSetMessagingTimeout(app, 0.3)

    var focusedValue: AnyObject?
    guard AXUIElementCopyAttributeValue(app, kAXFocusedUIElementAttribute as CFString, &focusedValue) == .success,
          let focused = focusedValue,
          CFGetTypeID(focused) == AXUIElementGetTypeID() else {
        return false
    }
    let element = focused as! AXUIElement

    var roleValue: AnyObject?
    _ = AXUIElementCopyAttributeValue(element, kAXRoleAttribute as CFString, &roleValue)
    let role = roleValue as? String ?? ""

    var subroleValue: AnyObject?
    _ = AXUIElementCopyAttributeValue(element, kAXSubroleAttribute as CFString, &subroleValue)
    let subrole = subroleValue as? String ?? ""

    if role == "AXSecureTextField" || subrole == "AXSecureTextField" {
        return false
    }
    guard writableRoles.contains(role) else {
        return false
    }

    var settable: DarwinBoolean = false
    guard AXUIElementIsAttributeSettable(element, kAXSelectedTextAttribute as CFString, &settable) == .success,
          settable.boolValue else {
        return false
    }

    var beforeValue: AnyObject?
    _ = AXUIElementCopyAttributeValue(element, kAXValueAttribute as CFString, &beforeValue)
    let before = beforeValue as? String

    let status = AXUIElementSetAttributeValue(element, kAXSelectedTextAttribute as CFString, text as CFString)
    guard status == .success else { return false }

    if let before = before {
        var afterValue: AnyObject?
        _ = AXUIElementCopyAttributeValue(element, kAXValueAttribute as CFString, &afterValue)
        let after = afterValue as? String
        if let after = after, after == before {
            return false
        }
    }

    return true
}

func readFocused(targetPid: pid_t?) -> [String: Any] {
    let pid: pid_t = {
        if let p = targetPid, p > 0 { return p }
        return NSWorkspace.shared.frontmostApplication?.processIdentifier ?? 0
    }()

    guard pid > 0, NSRunningApplication(processIdentifier: pid) != nil else {
        return ["text": "", "windowTitle": NSNull()]
    }

    let app = AXUIElementCreateApplication(pid)
    AXUIElementSetMessagingTimeout(app, 0.4)

    var windowTitle: String? = nil
    var windowValue: AnyObject?
    if AXUIElementCopyAttributeValue(app, kAXFocusedWindowAttribute as CFString, &windowValue) == .success,
       let win = windowValue, CFGetTypeID(win) == AXUIElementGetTypeID() {
        var titleVal: AnyObject?
        if AXUIElementCopyAttributeValue(win as! AXUIElement, kAXTitleAttribute as CFString, &titleVal) == .success {
            windowTitle = titleVal as? String
        }
    }
    if windowTitle == nil {
        var windowsVal: AnyObject?
        if AXUIElementCopyAttributeValue(app, kAXWindowsAttribute as CFString, &windowsVal) == .success,
           let winList = windowsVal as? [AnyObject], let firstWin = winList.first,
           CFGetTypeID(firstWin) == AXUIElementGetTypeID() {
            var titleVal: AnyObject?
            if AXUIElementCopyAttributeValue(firstWin as! AXUIElement, kAXTitleAttribute as CFString, &titleVal) == .success {
                windowTitle = titleVal as? String
            }
        }
    }

    var text = ""
    var focusedValue: AnyObject?
    if AXUIElementCopyAttributeValue(app, kAXFocusedUIElementAttribute as CFString, &focusedValue) == .success,
       let element = focusedValue, CFGetTypeID(element) == AXUIElementGetTypeID() {
        let el = element as! AXUIElement
        var roleVal: AnyObject?
        _ = AXUIElementCopyAttributeValue(el, kAXRoleAttribute as CFString, &roleVal)
        let role = roleVal as? String ?? ""
        var subroleVal: AnyObject?
        _ = AXUIElementCopyAttributeValue(el, kAXSubroleAttribute as CFString, &subroleVal)
        let subrole = subroleVal as? String ?? ""

        if role != "AXSecureTextField" && subrole != "AXSecureTextField" {
            var selVal: AnyObject?
            if AXUIElementCopyAttributeValue(el, kAXSelectedTextAttribute as CFString, &selVal) == .success,
               let sel = selVal as? String, !sel.isEmpty {
                text = sel
            } else {
                var valVal: AnyObject?
                if AXUIElementCopyAttributeValue(el, kAXValueAttribute as CFString, &valVal) == .success,
                   let val = valVal as? String {
                    text = val
                }
            }
        }
    }

    return [
        "text": text,
        "windowTitle": windowTitle != nil ? windowTitle! : NSNull()
    ]
}

// MARK: - Client Connection & JSON-RPC 2.0 Handling

var activeConnections: [Int32: ClientConnection] = [:]

final class ClientConnection {
    let fd: Int32
    let source: DispatchSourceRead
    var buffer = Data()

    init(fd: Int32) {
        self.fd = fd
        self.source = DispatchSource.makeReadSource(fileDescriptor: fd, queue: .main)

        source.setEventHandler { [weak self] in
            self?.readAvailable()
        }
        source.setCancelHandler { [fd] in
            close(fd)
        }
        source.resume()
    }

    func readAvailable() {
        var temp = [UInt8](repeating: 0, count: 4096)
        let bytesRead = read(fd, &temp, temp.count)
        if bytesRead <= 0 {
            closeConnection()
            return
        }
        buffer.append(temp, count: bytesRead)
        processBuffer()
    }

    func processBuffer() {
        while let newlineIndex = buffer.firstIndex(of: UInt8(ascii: "\n")) {
            let lineData = buffer.subdata(in: 0..<newlineIndex)
            buffer.removeSubrange(0...newlineIndex)
            var trimmed = lineData
            if trimmed.last == UInt8(ascii: "\r") {
                trimmed.removeLast()
            }
            if !trimmed.isEmpty {
                handleRPC(trimmed)
            }
        }
    }

    func handleRPC(_ data: Data) {
        guard let obj = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any] else {
            sendError(id: NSNull(), code: -32700, message: "Parse error")
            return
        }
        let id = obj["id"] ?? NSNull()
        guard let method = obj["method"] as? String else {
            sendError(id: id, code: -32600, message: "Invalid Request: missing method")
            return
        }
        let params = obj["params"]
        dispatchMethod(id: id, method: method, params: params)
    }

    func dispatchMethod(id: Any, method: String, params: Any?) {
        switch method {
        case "ping":
            handlePing(id: id)
        case "text.insert":
            handleTextInsert(id: id, params: params)
        case "text.read":
            handleTextRead(id: id, params: params)
        case "quit", "shutdown":
            sendResult(id: id, result: ["status": "shutting_down"])
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.05) {
                cleanupAndExit(code: 0)
            }
        default:
            sendError(id: id, code: -32601, message: "Method not found: \(method)")
        }
    }

    func handlePing(id: Any) {
        let result: [String: Any] = [
            "status": "pong",
            "version": "1.0.0",
            "pid": ProcessInfo.processInfo.processIdentifier
        ]
        sendResult(id: id, result: result)
    }

    func handleTextInsert(id: Any, params: Any?) {
        var text: String? = nil
        var targetPid: Int? = nil
        var deliveryStrategy: String? = nil
        var keepOnClipboard = false

        if let dict = params as? [String: Any] {
            text = dict["text"] as? String
            targetPid = dict["targetPid"] as? Int
            deliveryStrategy = dict["deliveryStrategy"] as? String
            keepOnClipboard = dict["keepOnClipboard"] as? Bool ?? false
        } else if let arr = params as? [Any] {
            if arr.count > 0 { text = arr[0] as? String }
            if arr.count > 1 { targetPid = arr[1] as? Int }
            if arr.count > 2 { deliveryStrategy = arr[2] as? String }
        }

        guard let textToInsert = text else {
            sendResult(id: id, result: [
                "success": false,
                "methodUsed": "none",
                "elapsedMs": 0,
                "error": "Missing 'text' parameter"
            ])
            return
        }

        let pid: pid_t = {
            if let p = targetPid, p > 0 { return pid_t(p) }
            return NSWorkspace.shared.frontmostApplication?.processIdentifier ?? 0
        }()

        let start = ProcessInfo.processInfo.systemUptime
        let strategy = (deliveryStrategy ?? "auto").lowercased()

        // Tier 1: Direct AX injection (kAXSelectedTextAttribute) on focused element if settable
        if strategy == "ax" || strategy == "auto" {
            if pid > 0 && tryAxInsert(text: textToInsert, pid: pid) {
                let elapsed = max(1, Int((ProcessInfo.processInfo.systemUptime - start) * 1000.0))
                sendResult(id: id, result: [
                    "success": true,
                    "methodUsed": "ax",
                    "elapsedMs": elapsed
                ])
                return
            }
            if strategy == "ax" {
                let elapsed = max(1, Int((ProcessInfo.processInfo.systemUptime - start) * 1000.0))
                sendResult(id: id, result: [
                    "success": false,
                    "methodUsed": "none",
                    "elapsedMs": elapsed,
                    "error": "AX injection failed or field not settable"
                ])
                return
            }
        }

        // Tier 2: fast paste, adapted from OpenWhispr (MIT, see THIRD_PARTY_NOTICES.md). Only when the caller left the
        // choice to us: typed, a "{" makes a code editor add its own "}" (LeetCode and VS Code, 26 Nov), so code asks
        // for "paste" and gets a real one.
        let isChromium = strategy == "auto" && pid > 0 && isChromiumOrElectron(pid: pid)
        if isChromium,
           keyboardIsPlainLayout(),
           let chunks = typingChunks(for: textToInsert) {
            if type(chunks, into: pid) {
                let elapsed = max(1, Int((ProcessInfo.processInfo.systemUptime - start) * 1000.0))
                sendResult(id: id, result: [
                    "success": true,
                    "methodUsed": "typed_chunks",
                    "elapsedMs": elapsed
                ])
                return
            }
        }

        // Otherwise: NSPasteboardItemDataProvider promise provider + synthetic ⌘V with immediate restore upon read receipt
        let pasted = tryPasteboardPromise(text: textToInsert, targetPid: pid, keepOnClipboard: keepOnClipboard)
        let elapsed = max(1, Int((ProcessInfo.processInfo.systemUptime - start) * 1000.0))
        sendResult(id: id, result: [
            "success": pasted != nil,
            "methodUsed": pasted ?? "none",
            "elapsedMs": elapsed
        ])
    }

    func handleTextRead(id: Any, params: Any?) {
        var targetPid: Int? = nil
        if let dict = params as? [String: Any] {
            targetPid = dict["targetPid"] as? Int
        } else if let arr = params as? [Any], arr.count > 0 {
            targetPid = arr[0] as? Int
        }

        let pid: pid_t? = (targetPid != nil && targetPid! > 0) ? pid_t(targetPid!) : nil
        let result = readFocused(targetPid: pid)
        sendResult(id: id, result: result)
    }

    func sendResult(id: Any, result: Any) {
        let response: [String: Any] = [
            "jsonrpc": "2.0",
            "id": id,
            "result": result
        ]
        sendResponse(response)
    }

    func sendError(id: Any, code: Int, message: String) {
        let response: [String: Any] = [
            "jsonrpc": "2.0",
            "id": id,
            "error": [
                "code": code,
                "message": message
            ]
        ]
        sendResponse(response)
    }

    func sendResponse(_ obj: [String: Any]) {
        guard let data = try? JSONSerialization.data(withJSONObject: obj) else { return }
        var fullData = data
        fullData.append(UInt8(ascii: "\n"))
        fullData.withUnsafeBytes { rawBuffer in
            guard let ptr = rawBuffer.baseAddress else { return }
            var sent = 0
            let total = fullData.count
            while sent < total {
                let n = write(fd, ptr + sent, total - sent)
                if n <= 0 { break }
                sent += n
            }
        }
    }

    func closeConnection() {
        source.cancel()
        activeConnections.removeValue(forKey: fd)
    }
}

// MARK: - Server Setup & Lifecycle

func isDaemonAlreadyRunning() -> Bool {
    let testFD = socket(AF_UNIX, SOCK_STREAM, 0)
    guard testFD >= 0 else { return false }
    defer { close(testFD) }

    var addr = sockaddr_un()
    addr.sun_family = sa_family_t(AF_UNIX)
    let pathMax = MemoryLayout.size(ofValue: addr.sun_path)
    withUnsafeMutablePointer(to: &addr.sun_path) { ptr in
        let raw = UnsafeMutableRawPointer(ptr)
        socketPath.withCString { cstr in
            _ = strncpy(raw.assumingMemoryBound(to: CChar.self), cstr, pathMax - 1)
        }
    }

    let result = withUnsafePointer(to: &addr) { ptr in
        ptr.withMemoryRebound(to: sockaddr.self, capacity: 1) { sa in
            Darwin.connect(testFD, sa, socklen_t(MemoryLayout<sockaddr_un>.size))
        }
    }
    return result == 0
}

if isDaemonAlreadyRunning() {
    print("wiser-native-daemon is already running on \(socketPath)")
    exit(0)
}

unlink(socketPath)

let serverFD = socket(AF_UNIX, SOCK_STREAM, 0)
guard serverFD >= 0 else {
    fatalError("Failed to create socket: \(errno)")
}

let serverFlags = fcntl(serverFD, F_GETFL, 0)
_ = fcntl(serverFD, F_SETFL, serverFlags | O_NONBLOCK)

var addr = sockaddr_un()
addr.sun_family = sa_family_t(AF_UNIX)
let pathMax = MemoryLayout.size(ofValue: addr.sun_path)
withUnsafeMutablePointer(to: &addr.sun_path) { ptr in
    let raw = UnsafeMutableRawPointer(ptr)
    socketPath.withCString { cstr in
        _ = strncpy(raw.assumingMemoryBound(to: CChar.self), cstr, pathMax - 1)
    }
}

let bindResult = withUnsafePointer(to: &addr) { ptr in
    ptr.withMemoryRebound(to: sockaddr.self, capacity: 1) { sa in
        Darwin.bind(serverFD, sa, socklen_t(MemoryLayout<sockaddr_un>.size))
    }
}
guard bindResult == 0 else {
    fatalError("Failed to bind socket: \(errno)")
}

guard Darwin.listen(serverFD, 128) == 0 else {
    fatalError("Failed to listen on socket: \(errno)")
}

chmod(socketPath, 0o700)

// Signals & Clean Exit
signal(SIGPIPE, SIG_IGN)

let sigintSource = DispatchSource.makeSignalSource(signal: SIGINT, queue: .main)
sigintSource.setEventHandler {
    cleanupAndExit(code: 0)
}
sigintSource.resume()
signal(SIGINT, SIG_IGN)

let sigtermSource = DispatchSource.makeSignalSource(signal: SIGTERM, queue: .main)
sigtermSource.setEventHandler {
    cleanupAndExit(code: 0)
}
sigtermSource.resume()
signal(SIGTERM, SIG_IGN)

atexit {
    unlink(socketPath)
}

let listenSource = DispatchSource.makeReadSource(fileDescriptor: serverFD, queue: .main)
listenSource.setEventHandler {
    while true {
        var clientAddr = sockaddr_un()
        var clientAddrLen = socklen_t(MemoryLayout<sockaddr_un>.size)
        let clientFD = withUnsafeMutablePointer(to: &clientAddr) { ptr in
            ptr.withMemoryRebound(to: sockaddr.self, capacity: 1) { sa in
                Darwin.accept(serverFD, sa, &clientAddrLen)
            }
        }
        if clientFD < 0 {
            break
        }
        let flags = fcntl(clientFD, F_GETFL, 0)
        _ = fcntl(clientFD, F_SETFL, flags | O_NONBLOCK)
        let conn = ClientConnection(fd: clientFD)
        activeConnections[clientFD] = conn
    }
}
listenSource.resume()

print("wiser-native-daemon listening on \(socketPath)")
RunLoop.main.run()
