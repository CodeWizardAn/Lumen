// ax-ocr: finds words in a picture of the screen, and says exactly where they are on it.
//
// Wiser reaches things two ways already, and both ask somebody who knows: a web page presses its own
// button by the words on it (browserPage.ts), and a Mac app presses its own control by name (ax-press).
// Between them they cover most of a Mac — but not a canvas. Figma, Photoshop, a PDF, a slide, a video,
// a game, a screen shared from another machine: none of them tells Accessibility what is written in it,
// and for those Wiser had only the model's reading of a picture, which is slow and is a guess.
//
// This is the third way, and it is a measurement rather than a guess. macOS reads text in images itself
// (Vision, VNRecognizeTextRequest): on this Mac, offline, in about a tenth of a second, with no model to
// download and nothing to pay. It gives back the words AND the rectangle each sits in, so Wiser can say
// where "Export" is to the pixel instead of estimating it from a screenshot.
//
// It is given a picture rather than taking one, for two reasons. Wiser has already photographed the
// screen by the time it wants to read it, so taking a second picture is pure waste. And permission to
// record the screen belongs to the app that asked for it: a helper that captures for itself is asked
// again, by a dialog nobody is looking at, and simply hangs — which is exactly what the first version of
// this did on macOS 27. Given the picture, it needs no permission of its own at all.
//
// Coordinates come out in the screen points the mouse uses, so an answer can be clicked as it stands
// (src/main/clickAt.ts). The caller says which part of the screen the picture covers, in points.
//
//   ax-ocr <image|-> --list                    every line read, with its rectangle and words
//   ax-ocr <image|-> "Export"                  where those words are
//   ax-ocr <image|-> "Export" <x> <y> <w> <h>  ...when the picture is not of the main display
//
//   { "ok": true, "text": "Export", "point": { "x": 812, "y": 44 },
//     "box": { "x": 790, "y": 36, "width": 44, "height": 16 }, "confidence": 0.98 }
//   { "ok": false, "reason": "nothing reads like that", "nearest": ["Exit", "Explore"] }

import AppKit
import CoreGraphics
import Vision

/// Lines read with less certainty than this are noise: anti-aliasing on a gradient, mostly.
let minimumConfidence: Float = 0.3
/// A screen holds a few hundred lines of text; past this something has gone wrong.
let maxLines = 2_000

struct Found {
  let text: String
  /// In screen points, top-left origin: the coordinates the mouse uses.
  let box: CGRect
  let confidence: Float
  /// Kept so a few words inside this line can be measured on their own (see boxOfWords).
  let candidate: VNRecognizedText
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

func fail(_ reason: String) -> Never {
  print("{\"ok\":false,\"reason\":\"\(json(reason))\",\"nearest\":[]}")
  exit(0)
}

func normalised(_ text: String) -> String {
  text.lowercased().trimmingCharacters(in: .whitespacesAndNewlines)
}

/// How many single-letter changes turn `a` into `b`. Two rows, so a screenful of text costs nothing.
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
 * How far a line of read text is from the words asked for; 0 is the same words, bigger is further.
 * A line that holds the asked words counts as near however much else it runs on, because a button read
 * as "Export as PNG" is a real answer to "Export" and its extra words should not push it down the list.
 */
func closeness(of line: String, to wanted: String) -> Int {
  let left = normalised(line)
  let right = normalised(wanted)
  if left == right { return 0 }
  if left.contains(right) || right.contains(left) { return 1 + abs(left.count - right.count) }
  return 2 + editDistance(Array(left), Array(right))
}

// ---------- what we were asked ----------

let arguments = CommandLine.arguments
guard arguments.count > 2 else {
  print("{\"ok\":false,\"reason\":\"usage: ax-ocr <image|-> <text|--list> [x y width height]\"}")
  exit(1)
}
let imagePath = arguments[1]
let wanted = arguments[2]
let isListing = wanted == "--list"

/// Where the picture sits on the screen, in points. Without it, the main display's own frame is assumed.
let region: CGRect = {
  if arguments.count >= 7, let x = Double(arguments[3]), let y = Double(arguments[4]),
     let width = Double(arguments[5]), let height = Double(arguments[6]) {
    return CGRect(x: x, y: y, width: width, height: height)
  }
  return CGDisplayBounds(CGMainDisplayID())
}()
guard region.width > 0, region.height > 0 else { fail("that part of the screen has no size") }

let source: CGImageSource?
if imagePath == "-" || imagePath == "--stdin" {
  let data = FileHandle.standardInput.readDataToEndOfFile()
  source = CGImageSourceCreateWithData(data as CFData, nil)
} else {
  source = CGImageSourceCreateWithURL(URL(fileURLWithPath: imagePath) as CFURL, nil)
}

guard let source = source,
      let image = CGImageSourceCreateImageAtIndex(source, 0, nil)
else { fail("could not decode image data") }

// ---------- read it ----------

let startedAt = Date()
let request = VNRecognizeTextRequest()
// Fast, not accurate, and measured rather than assumed: on macOS 27 the "accurate" level does not take
// the two or three times longer the name suggests, it takes minutes — 300 s on a 1024-wide image without
// finishing, against 574 ms for the whole 2560-wide screen on "fast", which read 150 lines of it. Reading
// at full size on "fast" beats shrinking the picture by a wide margin too: at 1280 wide only 67 lines are
// found, because interface text is small and half of it stops being legible.
// Language correction is off on purpose — "Cmd", "npm", "px" and a file name are not misspellings, and
// correcting them is how the word Wiser was asked for stops matching. Hindi is in the list because macOS
// reads it (hi-IN and mr-IN are both supported) and Wiser's users dictate in it.
request.recognitionLevel = .fast
request.usesLanguageCorrection = false
request.recognitionLanguages = ["en-US", "hi-IN"]
do {
  try VNImageRequestHandler(cgImage: image, options: [:]).perform([request])
} catch {
  fail("macOS could not read the picture: \(error.localizedDescription)")
}

// The picture is in pixels and the screen is in points: on a Retina display there are two of the former
// per one of the latter, and every box below is divided by this to land where the pointer would go.
let pixelsPerPointX = CGFloat(image.width) / region.width
let pixelsPerPointY = CGFloat(image.height) / region.height

/// Vision measures from the bottom-left of the image in fractions of it; the screen measures from the
/// top-left in points. This is the one place the two meet, so it is the one place to get wrong.
func toScreen(_ unit: CGRect) -> CGRect {
  CGRect(
    x: region.origin.x + (unit.minX * CGFloat(image.width)) / pixelsPerPointX,
    y: region.origin.y + ((1 - unit.maxY) * CGFloat(image.height)) / pixelsPerPointY,
    width: (unit.width * CGFloat(image.width)) / pixelsPerPointX,
    height: (unit.height * CGFloat(image.height)) / pixelsPerPointY
  )
}

var found: [Found] = []
for observation in (request.results ?? []) {
  guard found.count < maxLines else { break }
  guard let candidate = observation.topCandidates(1).first, candidate.confidence >= minimumConfidence else { continue }
  let line = candidate.string.trimmingCharacters(in: .whitespacesAndNewlines)
  if line.isEmpty { continue }
  found.append(Found(text: line, box: toScreen(observation.boundingBox), confidence: candidate.confidence, candidate: candidate))
}

/**
 * Where inside a read line a few of its words actually sit.
 *
 * This is not a refinement, it is the difference between working and not. Vision reads a *line*, and a
 * row of separate buttons is one line to it: a bookmarks bar came back as the single string
 * "YouTube lJ wellfound". Asked for "YouTube", the middle of that line is the gap between two
 * bookmarks — a click that hits nothing, which is precisely the failure this tool exists to end.
 * macOS will measure a substring of what it read, so the place pressed is the place those words are.
 */
func boxOfWords(_ wanted: String, inside line: Found) -> CGRect? {
  guard let range = line.candidate.string.range(of: wanted, options: [.caseInsensitive, .diacriticInsensitive]),
        let piece = try? line.candidate.boundingBox(for: range)
  else { return nil }
  return toScreen(piece.boundingBox)
}

func boxJSON(_ box: CGRect) -> String {
  "{\"x\":\(Int(box.origin.x.rounded())),\"y\":\(Int(box.origin.y.rounded())),\"width\":\(Int(box.width.rounded())),\"height\":\(Int(box.height.rounded()))}"
}

if isListing {
  FileHandle.standardError.write(
    "image=\(image.width)x\(image.height)px region=\(Int(region.width))x\(Int(region.height))pt lines=\(found.count) in \(Int(Date().timeIntervalSince(startedAt) * 1000))ms\n".data(using: .utf8)!
  )
  let lines = found.prefix(400).map { line -> String in
    var wordsJSON: [String] = []
    let candidateText = line.candidate.string
    candidateText.enumerateSubstrings(in: candidateText.startIndex..<candidateText.endIndex, options: .byWords) { substring, range, _, _ in
      guard let word = substring, !word.isEmpty else { return }
      if let piece = try? line.candidate.boundingBox(for: range) {
        wordsJSON.append("{\"text\":\"\(json(word))\",\"box\":\(boxJSON(toScreen(piece.boundingBox)))}")
      }
    }
    return "{\"text\":\"\(json(line.text))\",\"box\":\(boxJSON(line.box)),\"confidence\":\(String(format: "%.2f", line.confidence)),\"words\":[\(wordsJSON.joined(separator: ","))]}"
  }
  print("{\"ok\":true,\"count\":\(found.count),\"lines\":[\(lines.joined(separator: ","))]}")
  exit(0)
}

// The same words exactly, else the line that plainly holds them, preferring the shortest such line:
// asked for "Export", a button read as "Export" beats a sentence that mentions exporting.
let target = normalised(wanted)
let exact = found.filter { normalised($0.text) == target }
let holding = found.filter { normalised($0.text).contains(target) }.sorted { $0.text.count < $1.text.count }
guard let match = exact.first ?? holding.first else {
  var offered: [String] = []
  var offeredAlready = Set<String>()
  for line in found.sorted(by: { closeness(of: $0.text, to: wanted) < closeness(of: $1.text, to: wanted) }) {
    let key = normalised(line.text)
    if offeredAlready.contains(key) { continue }
    offeredAlready.insert(key)
    offered.append(line.text)
    if offered.count == 12 { break }
  }
  print("{\"ok\":false,\"reason\":\"nothing reads like that\",\"nearest\":[\(offered.map { "\"\(json($0))\"" }.joined(separator: ","))]}")
  exit(0)
}

// More than one of the same words is not something to pick between: "Delete" against four rows is a
// question for the person, not a coin toss, and pressing the wrong one of those is the worst outcome here.
if exact.count > 1 {
  print("{\"ok\":false,\"reason\":\"those words are in \(exact.count) places on screen\",\"nearest\":[],\"ambiguous\":\(exact.count)}")
  exit(0)
}

// Exactly those words gets the line's own box; words inside a longer line get their own place in it.
let box = exact.first != nil ? match.box : (boxOfWords(wanted, inside: match) ?? match.box)
print(
  "{\"ok\":true,\"text\":\"\(json(match.text))\",\"point\":{\"x\":\(Int(box.midX.rounded())),\"y\":\(Int(box.midY.rounded()))},\"box\":\(boxJSON(box)),\"confidence\":\(String(format: "%.2f", match.confidence))}"
)
