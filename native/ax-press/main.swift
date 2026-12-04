// ax-press: presses a real control by its name, through macOS Accessibility.
//
// No coordinates. Wiser asks the app for the button, link, tab or menu item called "Publish" and asks
// that element to press itself (kAXPressAction), the way a screen reader does. The app does the rest:
// no mouse is moved, nothing is guessed from a screenshot, and a window that isn't in front still works.
// When nothing matches, Wiser says so instead of pressing something else.
//
// Prints one JSON object:
//   { "ok": true, "role": "AXButton", "label": "LinkedIn" }
//   { "ok": false, "reason": "nothing called that", "nearest": ["LinkedIn", "DEV"] }
//
//   ax-press <pid> <name>           press the control called <name>
//   ax-press <pid> <name> --locate  find the control's screen bounds without pressing it
//   ax-press <pid> --list           print every control that can be pressed (for trying this out)

import AppKit
import ApplicationServices

let maxElements = 8_000
/// How many controls a --list reports. Only a diagnostic: the model is handed the 12 nearest, never this.
let listCap = 2_000
let timeBudget: TimeInterval = 3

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
  if let ordered = attribute(element, "AXChildrenInNavigationOrder") as? [AXUIElement], !ordered.isEmpty { return ordered }
  return (attribute(element, kAXChildrenAttribute) as? [AXUIElement]) ?? []
}

/// What this control is called, by any of the names an app may give it.
func name(_ element: AXUIElement) -> String? {
  if let title = attribute(element, "AXTitleUIElement"), CFGetTypeID(title) == AXUIElementGetTypeID(),
     let text = string(title as! AXUIElement, kAXValueAttribute) {
    return text
  }
  return string(element, kAXTitleAttribute) ?? string(element, kAXDescriptionAttribute) ?? string(element, kAXValueAttribute)
}

/// Can this element be pressed, and does it say so itself?
func canBePressed(_ element: AXUIElement) -> Bool {
  var actions: CFArray?
  guard AXUIElementCopyActionNames(element, &actions) == .success, let names = actions as? [String] else { return false }
  return names.contains(kAXPressAction as String)
}

func normalised(_ text: String) -> String {
  text.lowercased().trimmingCharacters(in: .whitespacesAndNewlines)
}

/// How many single-letter changes turn `a` into `b`. Two rows, so a menu of thousands costs nothing.
func editDistance(_ a: [Character], _ b: [Character]) -> Int {
  if a.isEmpty { return b.count }
  if b.isEmpty { return a.count }
  var previous = Array(0...b.count)
  var current = previous
  for i in 1...a.count {
    current[0] = i
    for j in 1...b.count {
      current[j] = min(previous[j] + 1, current[j - 1] + 1, previous[j - 1] + (a[i - 1] == b[j - 1] ? 0 : 1))
    }
    swap(&previous, &current)
  }
  return previous[b.count]
}

/**
 * How far `label` is from the name that was asked for: 0 is the same word, and bigger is further away.
 * Only used to order the controls Wiser offers back when nothing matched, so that the list begins with
 * the ones worth saying instead of whichever happened to be walked first. A label that holds the asked
 * name (or the other way about) counts as near however long the rest of it runs on, because "Sign in
 * with Google" is a real answer to "sign in" and its extra words should not push it down the list.
 */
func closeness(of label: String, to wanted: String) -> Int {
  let left = normalised(label)
  let right = normalised(wanted)
  if left == right { return 0 }
  if left.contains(right) || right.contains(left) { return 1 + abs(left.count - right.count) }
  return 2 + editDistance(Array(left), Array(right))
}

let arguments = CommandLine.arguments
guard arguments.count > 2, let pid = pid_t(arguments[1]), pid > 0 else {
  print("{\"ok\":false,\"reason\":\"usage: ax-press <pid> <name|--list>\"}")
  exit(1)
}
let wanted = arguments[2]
let isListing = wanted == "--list"
let isLocating = arguments.count > 3 && arguments[3] == "--locate"

let app = AXUIElementCreateApplication(pid)
AXUIElementSetMessagingTimeout(app, 1.0)
// Chromium builds its tree only for a client that asks (see ax-reader).
AXUIElementSetAttributeValue(app, "AXManualAccessibility" as CFString, kCFBooleanTrue)

typealias Control = (element: AXUIElement, role: String, label: String)
var found: [Control] = []
var seen = 0
let startedAt = Date()
let target = isListing ? "" : normalised(wanted)
/// The control of exactly that name, the moment it is met: the walk stops there.
var exactHit: Control?

func walk(_ element: AXUIElement) {
  if exactHit != nil || seen >= maxElements || Date().timeIntervalSince(startedAt) > timeBudget { return }
  seen += 1
  if canBePressed(element), let label = name(element), !label.isEmpty {
    let control: Control = (element, string(element, kAXRoleAttribute) ?? "", label)
    found.append(control)
    // Asked for one name and standing on it: walking the rest of a menu tree could only find the
    // same word again, and this runs while someone waits for the press.
    if !isListing && normalised(label) == target {
      exactHit = control
      return
    }
  }
  for child in children(element) { walk(child) }
}

func windowsOf(_ app: AXUIElement) -> [AXUIElement] {
  (attribute(app, kAXWindowsAttribute) as? [AXUIElement]) ?? []
}

/// The windows first, then the menu bar: a window's own buttons are what someone means by a name both
/// carry ("Share" in the toolbar, not Share in a menu), and a menu tree is deep enough to eat the budget.
var windowsNow = windowsOf(app)
for window in windowsNow { walk(window) }
var controlsInWindows = found.count
for child in children(app) where string(child, kAXRoleAttribute) == "AXMenuBar" { walk(child) }

// Chromium builds its tree only once a client has asked and a moment has passed (see ax-reader), so an
// app reporting no windows may still be about to have some. That wait used to run before anything else,
// which spent it in full on every app that simply has no window open — a menu item in Calendar cost
// three seconds to press. It is paid here instead: only when the windows really were empty and nothing
// of that name turned up in the menu bar, which is the only case it was ever for.
var waitedMs = 0
if exactHit == nil && windowsNow.isEmpty {
  while windowsNow.isEmpty && waitedMs < 2_500 {
    usleep(100_000)
    waitedMs += 100
    windowsNow = windowsOf(app)
  }
  let beforeLateWindows = found.count
  for window in windowsNow { walk(window) }
  controlsInWindows += found.count - beforeLateWindows
}

func json(_ text: String) -> String {
  var escaped = ""
  for character in text.unicodeScalars {
    switch character {
    case "\"": escaped += "\\\""
    case "\\": escaped += "\\\\"
    case "\n": escaped += "\\n"
    case "\t": escaped += "\\t"
    default: escaped.unicodeScalars.append(character)
    }
  }
  return escaped
}

if isListing {
  let windowCount = (attribute(app, kAXWindowsAttribute) as? [AXUIElement])?.count ?? -1
  FileHandle.standardError.write("trusted=\(AXIsProcessTrusted()) windows=\(windowCount) waited=\(waitedMs)ms\n".data(using: .utf8)!)
  let lines = found.prefix(listCap).map { "{\"role\":\"\(json($0.role))\",\"label\":\"\(json($0.label))\"}" }
  print("{\"ok\":true,\"count\":\(found.count),\"inWindows\":\(controlsInWindows),\"seen\":\(seen),\"controls\":[\(lines.joined(separator: ","))]}")
  exit(0)
}

// Exactly what it is called, else the one that plainly contains it: a bookmark named "LinkedIn" when
// asked for "LinkedIn", never "LinkedIn Learning" while a plain "LinkedIn" is there.
let contains = found.first { normalised($0.label).contains(target) }
guard let match = exactHit ?? contains else {
  // Nothing of that name: Wiser hands back the controls this window really has, nearest first, so the
  // next try is made from what is there instead of the same name again. Each label once, however many
  // controls carry it: a list that says "Open" four times tells the user nothing the first one didn't.
  var offered: [String] = []
  var offeredAlready = Set<String>()
  for control in found.sorted(by: { closeness(of: $0.label, to: wanted) < closeness(of: $1.label, to: wanted) }) {
    let key = normalised(control.label)
    if offeredAlready.contains(key) { continue }
    offeredAlready.insert(key)
    offered.append(control.label)
    if offered.count == 12 { break }
  }
  let nearest = offered.map { "\"\(json($0))\"" }
  print("{\"ok\":false,\"reason\":\"nothing called that\",\"nearest\":[\(nearest.joined(separator: ","))]}")
  exit(0)
}

func bounds(of element: AXUIElement) -> CGRect? {
  guard let posValue = attribute(element, kAXPositionAttribute),
        let sizeValue = attribute(element, kAXSizeAttribute),
        CFGetTypeID(posValue) == AXValueGetTypeID(),
        CFGetTypeID(sizeValue) == AXValueGetTypeID() else {
    return nil
  }
  var point = CGPoint.zero
  var size = CGSize.zero
  guard AXValueGetValue(posValue as! AXValue, .cgPoint, &point),
        AXValueGetValue(sizeValue as! AXValue, .cgSize, &size),
        size.width > 0, size.height > 0 else {
    return nil
  }
  return CGRect(origin: point, size: size)
}

if isLocating {
  if let rect = bounds(of: match.element) {
    print("{\"ok\":true,\"role\":\"\(json(match.role))\",\"label\":\"\(json(match.label))\",\"box\":{\"x\":\(rect.origin.x),\"y\":\(rect.origin.y),\"width\":\(rect.size.width),\"height\":\(rect.size.height)}}")
  } else {
    print("{\"ok\":false,\"reason\":\"control has no screen bounds\",\"nearest\":[]}")
  }
  exit(0)
}

let result = AXUIElementPerformAction(match.element, kAXPressAction as CFString)
if result == .success {
  print("{\"ok\":true,\"role\":\"\(json(match.role))\",\"label\":\"\(json(match.label))\"}")
} else {
  print("{\"ok\":false,\"reason\":\"the app refused to press it\",\"role\":\"\(json(match.role))\",\"label\":\"\(json(match.label))\"}")
}
