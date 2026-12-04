// ax-writer: puts text into another app's focused text field, at its cursor, without bringing that app
// to the front and without touching the clipboard or sending a keystroke (macOS Accessibility).
//
// Wiser runs it when someone dictates into one app and switches to another before the words come back:
// the text belongs to the field they were talking to, so it is written there instead of pasted into
// whatever is in front now. The caller falls back to pasting when this says it could not.
//
// Text arrives on stdin (never an argument: it would show up in the process list). Prints one JSON
// object: { "ok": true, "role": "AXTextArea", "characters": 12 } or { "ok": false, "reason": "..." }.
// Password fields are never written to. Runs under Wiser's own Accessibility permission.
//
//   ax-writer <pid>        (text on stdin)

import AppKit
import ApplicationServices

/// One dictated phrase; past this something has gone wrong and nothing is written.
let maxCharacters = 20_000
/// Fields that take typed text. Anything else (a button, a list, a web area) is left to the caller.
let writableRoles: Set<String> = ["AXTextField", "AXTextArea", "AXComboBox", "AXSearchField"]

func attribute(_ element: AXUIElement, _ name: String) -> AnyObject? {
  var value: AnyObject?
  return AXUIElementCopyAttributeValue(element, name as CFString, &value) == .success ? value : nil
}

func string(_ element: AXUIElement, _ name: String) -> String? {
  return attribute(element, name) as? String
}

func fail(_ reason: String) -> Never {
  let data = try! JSONSerialization.data(withJSONObject: ["ok": false, "reason": reason])
  FileHandle.standardOutput.write(data)
  exit(0)
}

guard CommandLine.arguments.count > 1, let pid = pid_t(CommandLine.arguments[1]), pid > 0 else { fail("no pid") }

// stdin, not an argument: what someone dictates never appears in the process list.
let text = String(data: FileHandle.standardInput.readDataToEndOfFile(), encoding: .utf8) ?? ""
guard !text.isEmpty else { fail("nothing to write") }
guard text.count <= maxCharacters else { fail("too long") }
guard NSRunningApplication(processIdentifier: pid) != nil else { fail("that app has quit") }

let app = AXUIElementCreateApplication(pid)
// Half a second: this runs while they are typing elsewhere, so it must never hang the queue.
AXUIElementSetMessagingTimeout(app, 0.5)

guard let focusedValue = attribute(app, kAXFocusedUIElementAttribute), CFGetTypeID(focusedValue) == AXUIElementGetTypeID() else {
  fail("that app reports nothing focused")
}
let element = focusedValue as! AXUIElement
let role = string(element, kAXRoleAttribute) ?? ""
let subrole = string(element, kAXSubroleAttribute) ?? ""

// Dictation never goes into a password field.
if role == "AXSecureTextField" || subrole == "AXSecureTextField" { fail("the cursor is in a password field") }
guard writableRoles.contains(role) else { fail("the cursor is not in a text field (\(role.isEmpty ? "no role" : role))") }

var settable: DarwinBoolean = false
if AXUIElementIsAttributeSettable(element, kAXSelectedTextAttribute as CFString, &settable) != .success || !settable.boolValue {
  fail("that field will not take text this way")
}

// The value before, so a write the app accepts but ignores (Chromium does) is reported as a failure
// rather than silently losing the words.
let before = string(element, kAXValueAttribute)

// Setting the selected text inserts at the cursor, or replaces what is selected, exactly like typing it:
// the whole field's value is never overwritten, so a half-written note keeps what is already in it.
let status = AXUIElementSetAttributeValue(element, kAXSelectedTextAttribute as CFString, text as CFString)
guard status == .success else { fail("that field refused the text (AX error \(status.rawValue))") }

if let before, let after = string(element, kAXValueAttribute), after == before {
  fail("that field took the text and did not change")
}

let data = try JSONSerialization.data(withJSONObject: ["ok": true, "role": role, "characters": text.count])
FileHandle.standardOutput.write(data)
