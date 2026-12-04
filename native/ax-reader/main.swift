// ax-reader: the text of the front window, as the app reports it to screen readers (macOS Accessibility).
//
// Wiser runs it when a question is asked, for apps that aren't an editor or a terminal (Gmail, Slack,
// Notes, forms): the exact words, including text scrolled off screen, instead of reading pixels.
// Prints one JSON object: { "app", "window", "focused": { "role", "label", "value", "selected" }, "text" }.
// Password fields are never read. Runs under Wiser's own Accessibility permission.
//
//   ax-reader [pid] [wait-ms]     (default: the frontmost app; wait up to 600 ms for a Chromium page)

import AppKit
import ApplicationServices

/// Enough for a long email thread or a busy Slack channel; past this it's cut.
let maxCharacters = 40_000
/// A deep web page has tens of thousands of elements: one read stops after this many, or this long.
let maxElements = 6_000
let timeBudget: TimeInterval = 1

func attribute(_ element: AXUIElement, _ name: String) -> AnyObject? {
  var value: AnyObject?
  return AXUIElementCopyAttributeValue(element, name as CFString, &value) == .success ? value : nil
}

func string(_ element: AXUIElement, _ name: String) -> String? {
  guard let value = attribute(element, name) as? String else { return nil }
  let trimmed = value.trimmingCharacters(in: .whitespacesAndNewlines)
  return trimmed.isEmpty ? nil : trimmed
}

func children(_ element: AXUIElement) -> [AXUIElement] {
  // Reading order where the app gives one; web pages often give an empty one, so then the plain list.
  if let ordered = attribute(element, "AXChildrenInNavigationOrder") as? [AXUIElement], !ordered.isEmpty { return ordered }
  return (attribute(element, kAXChildrenAttribute) as? [AXUIElement]) ?? []
}

func isSecret(_ element: AXUIElement) -> Bool {
  let role = string(element, kAXRoleAttribute) ?? ""
  let subrole = string(element, kAXSubroleAttribute) ?? ""
  return role == "AXSecureTextField" || subrole == "AXSecureTextField"
}

/// A field's name, from its label, title, placeholder or description: "To", "Subject", "Search".
func label(_ element: AXUIElement) -> String? {
  if let title = attribute(element, "AXTitleUIElement"), CFGetTypeID(title) == AXUIElementGetTypeID(), let text = string(title as! AXUIElement, kAXValueAttribute) {
    return text
  }
  return string(element, kAXTitleAttribute) ?? string(element, kAXPlaceholderValueAttribute) ?? string(element, kAXDescriptionAttribute)
}

// ---------- The windows on the screen (ax-reader --windows) ----------
//
// What a click changed when it changed no app and no title: a menu, a popover or a panel (Control Center, a
// date picker) opens as a window of its own. One line each, front to back: owner pid, layer, window number, x, y,
// width, height. Needs no Accessibility; titles aren't read.
if CommandLine.arguments.contains("--windows") {
  let onScreen = (CGWindowListCopyWindowInfo([.optionOnScreenOnly, .excludeDesktopElements], kCGNullWindowID) as? [[String: Any]]) ?? []
  var windowLines: [String] = []
  for window in onScreen {
    let alpha = window[kCGWindowAlpha as String] as? Double ?? 1
    guard alpha > 0, let bounds = window[kCGWindowBounds as String] as? NSDictionary, let rect = CGRect(dictionaryRepresentation: bounds as CFDictionary) else { continue }
    let owner = window[kCGWindowOwnerPID as String] as? Int ?? 0
    let layer = window[kCGWindowLayer as String] as? Int ?? 0
    let number = window[kCGWindowNumber as String] as? Int ?? 0
    windowLines.append("\(owner)\t\(layer)\t\(number)\t\(Int(rect.origin.x))\t\(Int(rect.origin.y))\t\(Int(rect.width))\t\(Int(rect.height))")
  }
  print(windowLines.joined(separator: "\n"))
  exit(0)
}

let pid: pid_t = CommandLine.arguments.count > 1 ? pid_t(CommandLine.arguments[1]) ?? 0 : NSWorkspace.shared.frontmostApplication?.processIdentifier ?? 0
guard pid > 0 else { exit(1) }
let app = AXUIElementCreateApplication(pid)
AXUIElementSetMessagingTimeout(app, 0.5)

// Chromium apps (Chrome, Slack, VS Code, Notion) build a page's accessibility tree only for a client that
// asks: Electron is asked with AXManualAccessibility (it switches on 2 s later and keeps it until it quits),
// Chrome builds it for clients reading its roles. Best effort: Electron 44 switches its mode on from this
// request but still shows no page text, so for those apps Wiser has the screenshot alone.
// AXEnhancedUserInterface is never set: it makes every window animate, and Chromium takes it for a screen reader.
AXUIElementSetAttributeValue(app, "AXManualAccessibility" as CFString, kCFBooleanTrue)
let runningApp = NSRunningApplication(processIdentifier: pid)
let bundleId = runningApp?.bundleIdentifier ?? ""
// Native apps accept the attribute too (and ignore it): only an app with Electron inside waits for a page.
let isElectron = runningApp?.bundleURL.map { FileManager.default.fileExists(atPath: $0.appendingPathComponent("Contents/Frameworks/Electron Framework.framework").path) } ?? false
let isChromiumBrowser = ["com.google.Chrome", "com.google.Chrome.beta", "com.microsoft.edgemac", "com.brave.Browser", "company.thebrowser.Browser", "com.vivaldi.Vivaldi", "com.operasoftware.Opera"].contains(bundleId)
/// How long to wait for a page that is still being built (ms, second argument); Wiser sends what it has then.
let waitForPageMs = CommandLine.arguments.count > 2 ? Int(CommandLine.arguments[2]) ?? 600 : 600

guard let windowValue = attribute(app, kAXFocusedWindowAttribute) ?? (attribute(app, kAXWindowsAttribute) as? [AnyObject])?.first,
  CFGetTypeID(windowValue) == AXUIElementGetTypeID()
else { exit(2) }
let window = windowValue as! AXUIElement

// ---------- The window as a map: what is in it and exactly where (ax-reader <pid> <wait> --map) ----------
//
// Wiser points at and presses things by where they really are, not where a picture suggests they are. The app
// already knows: each element it shows Accessibility has a frame in screen points. This lists the visible ones a
// person could name: what can be pressed (it has a press action), what can be typed into (its value can be set),
// text, headings and described images. What an element can do decides, never its app or its name.
//
//   { "ok": true, "app", "window", "windowBox": {x,y,width,height},
//     "items": [ { "role": "AXButton", "kind": "control", "name": "Submit", "box": {x,y,width,height} } ] }
if CommandLine.arguments.contains("--map") {
  /// A busy window holds a few hundred things worth naming; past this the rest is cut, nearest the top first.
  let maxItems = 600
  let maxNameLength = 160

  func frame(_ element: AXUIElement) -> CGRect? {
    guard let position = attribute(element, kAXPositionAttribute), let size = attribute(element, kAXSizeAttribute),
      CFGetTypeID(position) == AXValueGetTypeID(), CFGetTypeID(size) == AXValueGetTypeID()
    else { return nil }
    var point = CGPoint.zero
    var extent = CGSize.zero
    guard AXValueGetValue(position as! AXValue, .cgPoint, &point), AXValueGetValue(size as! AXValue, .cgSize, &extent) else { return nil }
    return CGRect(origin: point, size: extent)
  }
  func actions(_ element: AXUIElement) -> [String] {
    var names: CFArray?
    return AXUIElementCopyActionNames(element, &names) == .success ? (names as? [String]) ?? [] : []
  }
  /// Something to type into: one of macOS's text-entry roles. (A settable value alone isn't one: a web page's whole
  /// area has one.)
  let textEntryRoles: Set<String> = ["AXTextField", "AXTextArea", "AXComboBox", "AXSearchField"]
  func isEditable(_ element: AXUIElement, role: String) -> Bool { textEntryRoles.contains(role) }
  /// The words inside an unnamed control (a button whose label is a text child), read shallowly.
  func innerText(_ element: AXUIElement, depth: Int = 0) -> String? {
    guard depth < 4 else { return nil }
    for child in children(element) {
      if (string(child, kAXRoleAttribute) ?? "") == "AXStaticText", let text = string(child, kAXValueAttribute) { return text }
      if let text = innerText(child, depth: depth + 1) { return text }
    }
    return nil
  }
  func clip(_ text: String) -> String {
    let flat = text.replacingOccurrences(of: "\\s+", with: " ", options: .regularExpression)
    return flat.count > maxNameLength ? String(flat.prefix(maxNameLength)) + "…" : flat
  }

  let windowBox = frame(window) ?? .null
  var items: [[String: Any]] = []
  var mapVisited = 0
  let mapStartedAt = Date()

  func addItem(_ element: AXUIElement, role: String, kind: String, name: String, box: CGRect) {
    items.append([
      "role": role, "kind": kind, "name": clip(name),
      "box": ["x": box.origin.x, "y": box.origin.y, "width": box.size.width, "height": box.size.height],
    ])
  }

  func mapWalk(_ element: AXUIElement, depth: Int) {
    guard depth < 60, mapVisited < maxElements, items.count < maxItems, Date().timeIntervalSince(mapStartedAt) < timeBudget else { return }
    mapVisited += 1
    if isSecret(element) { return }
    let role = string(element, kAXRoleAttribute) ?? ""
    let box = frame(element)
    // Off the window or too small to see: neither it nor what it holds is on the screen. (Scroll areas clip.)
    if let box, !windowBox.isNull, box.width >= 1, box.height >= 1, !box.intersects(windowBox) { return }
    let isVisible = box.map { $0.width >= 2 && $0.height >= 2 } ?? false
    // The window itself is the map, never an item on it.
    if depth > 0, isVisible, let box {
      if isEditable(element, role: role) {
        let value = string(element, kAXValueAttribute) ?? ""
        let name = label(element) ?? ""
        addItem(element, role: role, kind: "field", name: name.isEmpty ? value : (value.isEmpty ? name : "\(name): \(value)"), box: box)
        return
      }
      if actions(element).contains(kAXPressAction as String) {
        if let name = label(element) ?? string(element, kAXValueAttribute) ?? innerText(element) {
          addItem(element, role: role, kind: "control", name: name, box: box)
          // A button is a few words; a pressable panel holding more of the window (a list row, a whole web view)
          // is a container too, and what is inside it is worth naming as well.
          if windowBox.isNull || box.width * box.height < windowBox.width * windowBox.height * 0.05 { return }
        }
      }
      switch role {
      case "AXStaticText":
        if let text = string(element, kAXValueAttribute) ?? string(element, kAXTitleAttribute) { addItem(element, role: role, kind: "text", name: text, box: box) }
        return
      case "AXHeading":
        if let title = string(element, kAXTitleAttribute) ?? innerText(element) {
          addItem(element, role: role, kind: "heading", name: title, box: box)
          return
        }
      case "AXImage":
        if let description = string(element, kAXDescriptionAttribute) { addItem(element, role: role, kind: "image", name: description, box: box) }
        return
      default:
        break
      }
    }
    for child in children(element) { mapWalk(child, depth: depth + 1) }
  }
  mapWalk(window, depth: 0)

  // The menu bar's icons on the right (Control Center, Wi-Fi, Focus, other apps' status items): in no window, and
  // mostly pictures with no words on them to read off the screen, so only their owners' Accessibility names them.
  // Every app that can show one is asked, each briefly: one that doesn't answer is skipped, not waited for.
  let extrasStartedAt = Date()
  for owner in NSWorkspace.shared.runningApplications where owner.activationPolicy != .prohibited {
    guard Date().timeIntervalSince(extrasStartedAt) < 0.3, items.count < maxItems else { break }
    let ownerElement = AXUIElementCreateApplication(owner.processIdentifier)
    AXUIElementSetMessagingTimeout(ownerElement, 0.05)
    guard let bar = attribute(ownerElement, "AXExtrasMenuBar"), CFGetTypeID(bar) == AXUIElementGetTypeID() else { continue }
    for extra in children(bar as! AXUIElement) {
      guard let box = frame(extra), box.width >= 2, box.height >= 2,
        let name = string(extra, kAXDescriptionAttribute) ?? string(extra, kAXTitleAttribute) ?? string(extra, kAXHelpAttribute)
      else { continue }
      addItem(extra, role: string(extra, kAXRoleAttribute) ?? "AXMenuBarItem", kind: "control", name: name, box: box)
    }
  }

  var result: [String: Any] = [
    "ok": true,
    "app": runningApp?.localizedName ?? "",
    "window": string(window, kAXTitleAttribute) ?? "",
    "items": items,
  ]
  if !windowBox.isNull {
    result["windowBox"] = ["x": windowBox.origin.x, "y": windowBox.origin.y, "width": windowBox.size.width, "height": windowBox.size.height]
  }
  FileHandle.standardOutput.write(try JSONSerialization.data(withJSONObject: result))
  exit(0)
}

var lines: [String] = []
var characters = 0
var visited = 0
var hasPage = false
var walkStartedAt = Date()

func add(_ line: String) {
  guard characters < maxCharacters, line != lines.last else { return }
  lines.append(line)
  characters += line.count + 1
}

/// Depth first, in reading order: static text as it reads, fields as "[Subject] text".
func walk(_ element: AXUIElement, depth: Int) {
  guard depth < 60, visited < maxElements, characters < maxCharacters, Date().timeIntervalSince(walkStartedAt) < timeBudget else { return }
  visited += 1
  if isSecret(element) { return }
  let role = string(element, kAXRoleAttribute) ?? ""
  let elementChildren = children(element)
  switch role {
  case "AXStaticText":
    if let text = string(element, kAXValueAttribute) ?? string(element, kAXTitleAttribute) { add(text) }
    return
  case "AXTextField", "AXTextArea", "AXComboBox", "AXSearchField":
    let value = string(element, kAXValueAttribute) ?? ""
    add("[\(label(element) ?? "field")] \(value)")
    return
  case "AXHeading":
    if let title = string(element, kAXTitleAttribute) { add("# \(title)") }
  case "AXImage":
    if let description = string(element, kAXDescriptionAttribute) { add("[image: \(description)]") }
    return
  case "AXWebArea":
    if !elementChildren.isEmpty { hasPage = true }
  default:
    break
  }
  for child in elementChildren { walk(child, depth: depth + 1) }
}

func read() {
  lines = []
  characters = 0
  visited = 0
  walkStartedAt = Date()
  walk(window, depth: 0)
}
read()
// A Chromium window with no page yet is still being built: look again every 100 ms, for a while.
let waitStartedAt = Date()
while (isElectron || isChromiumBrowser) && !hasPage && Date().timeIntervalSince(waitStartedAt) * 1_000 < Double(waitForPageMs) {
  Thread.sleep(forTimeInterval: 0.1)
  read()
}

var focused: [String: String] = [:]
if let focusedValue = attribute(app, kAXFocusedUIElementAttribute), CFGetTypeID(focusedValue) == AXUIElementGetTypeID() {
  let element = focusedValue as! AXUIElement
  if !isSecret(element) {
    focused["role"] = string(element, kAXRoleAttribute)
    focused["label"] = label(element)
    focused["value"] = (string(element, kAXValueAttribute)).map { String($0.prefix(4_000)) }
    focused["selected"] = string(element, kAXSelectedTextAttribute).map { String($0.prefix(4_000)) }
  }
}

let output: [String: Any] = [
  "app": NSRunningApplication(processIdentifier: pid)?.localizedName ?? "",
  "window": string(window, kAXTitleAttribute) ?? "",
  "focused": focused,
  "text": String(lines.joined(separator: "\n").prefix(maxCharacters)),
]
let data = try JSONSerialization.data(withJSONObject: output)
FileHandle.standardOutput.write(data)
