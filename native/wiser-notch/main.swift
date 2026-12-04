// wiser-notch: Wiser alive in the MacBook notch (src/main/notch.ts drives it).
//
// Idle, it is nothing: the hardware notch, untouched. When Wiser does something, the notch grows sideways inside the
// menu bar, never down over the window below: Wiser's face in the left wing (the same eyes as the capsule beside the
// cursor, src/renderer/companion.ts) and four bars in the right, both in the colour of what is happening. Dictating is coral, listening to a question cyan, thinking and speaking violet,
// a save flashes mint and an error rose, each then settling back into the notch. The bars follow the real voice:
// theirs while they talk, Wiser's while it answers.
//
// Geometry, glow and springs come from the notch study (Desktop/Wiser-Hackathons-Grants/notch-ui-study), itself from
// boring.notch (GPL-3.0: the shape's idea, not its code) and OpenClicky's IslandGlow (MIT).
//
// The panel never takes a click or the keyboard: it is a picture over the notch, nothing more. On a screen with no
// notch it is a small black pill at the top centre of the main display, which behaves the same way.
//
// Reads lines on stdin, and quits when stdin closes (Wiser quit or restarted it):
//   mode idle|dictating|listening|thinking|speaking   what Wiser is doing now (stays until the next mode)
//   flash saved|error                                 a moment's colour, then back to the mode
//   level 0.0-1.0                                     how loud the voice is right now (~20 a second)
//   capture hide|show                                 left out of screen captures while Wiser takes its own look at the
//                                                     screen (it must see their screen, not itself), and back in after,
//                                                     so it still shows in their own screen recordings
import AppKit
import SwiftUI

// MARK: - What it shows

enum NotchMode: String {
  case idle, dictating, listening, thinking, speaking, saved, error

  /// Each colour means one thing (wiser-notch-layout-spec.md, "Multi-Color Semantic System").
  var color: Color {
    switch self {
    case .idle, .dictating: return Color(red: 1.0, green: 0.478, blue: 0.239) // #FF7A3D coral: dictating
    case .listening: return Color(red: 0.220, green: 0.741, blue: 0.973) // #38BDF8 cyan: hearing a question about the screen
    case .thinking, .speaking: return Color(red: 0.545, green: 0.361, blue: 0.965) // #8B5CF6 violet: working it out, answering
    case .saved: return Color(red: 0.063, green: 0.725, blue: 0.506) // #10B981 mint: kept
    case .error: return Color(red: 0.957, green: 0.247, blue: 0.369) // #F43F5E rose: didn't work
    }
  }

  /// How long a flash shows before the notch goes back to what it was doing.
  var flashSeconds: Double? {
    switch self {
    case .saved: return 1.4
    case .error: return 1.8
    default: return nil
    }
  }

  /// The bars follow a voice in these; in the rest they move on their own.
  var followsVoice: Bool { self == .dictating || self == .listening || self == .speaking }
}

final class NotchState: ObservableObject {
  @Published var mode: NotchMode = .idle
  /// Loudness, eased so the bars rise fast and fall gently.
  @Published var level: Double = 0
  private var baseMode: NotchMode = .idle
  private var flashTimer: Timer?

  func set(_ next: NotchMode) {
    baseMode = next
    if flashTimer == nil { show(next) }
  }

  func flash(_ kind: NotchMode) {
    flashTimer?.invalidate()
    show(kind)
    flashTimer = Timer.scheduledTimer(withTimeInterval: kind.flashSeconds ?? 1.4, repeats: false) { [weak self] _ in
      guard let self else { return }
      self.flashTimer = nil
      self.show(self.baseMode)
    }
  }

  func hear(_ loudness: Double) {
    let clamped = min(1, max(0, loudness))
    level = clamped > level ? clamped : level * 0.6 + clamped * 0.4
  }

  private func show(_ next: NotchMode) {
    guard next != mode else { return }
    // Lively out of the notch, no bounce back into it.
    let spring = next == .idle ? Animation.spring(response: 0.45, dampingFraction: 1.0) : Animation.spring(response: 0.42, dampingFraction: 0.8)
    withAnimation(spring) { mode = next }
    if !next.followsVoice { level = 0 }
  }
}

// MARK: - The shape (bezel-flared: it flows out of the menu bar's edge like the hardware notch)

struct NotchShape: Shape {
  var topCornerRadius: CGFloat = 6
  var bottomCornerRadius: CGFloat = 14

  func path(in rect: CGRect) -> Path {
    var path = Path()
    path.move(to: CGPoint(x: rect.minX, y: rect.minY))
    path.addQuadCurve(to: CGPoint(x: rect.minX + topCornerRadius, y: rect.minY + topCornerRadius), control: CGPoint(x: rect.minX + topCornerRadius, y: rect.minY))
    path.addLine(to: CGPoint(x: rect.minX + topCornerRadius, y: rect.maxY - bottomCornerRadius))
    path.addQuadCurve(to: CGPoint(x: rect.minX + topCornerRadius + bottomCornerRadius, y: rect.maxY), control: CGPoint(x: rect.minX + topCornerRadius, y: rect.maxY))
    path.addLine(to: CGPoint(x: rect.maxX - topCornerRadius - bottomCornerRadius, y: rect.maxY))
    path.addQuadCurve(to: CGPoint(x: rect.maxX - topCornerRadius, y: rect.maxY - bottomCornerRadius), control: CGPoint(x: rect.maxX - topCornerRadius, y: rect.maxY))
    path.addLine(to: CGPoint(x: rect.maxX - topCornerRadius, y: rect.minY + topCornerRadius))
    path.addQuadCurve(to: CGPoint(x: rect.maxX, y: rect.minY), control: CGPoint(x: rect.maxX - topCornerRadius, y: rect.minY))
    path.closeSubpath()
    return path
  }
}

// MARK: - The wings

/// One eye, as everything it can be at once (companion.ts's EyeTarget, in the notch's smaller size): a solid rounded
/// eye `w` by `h`, raised by `lift`, moved sideways by `wander`, and how far it has become an arc (`arc`, bowed up by
/// `bend` 1, down by -1), a cross (`cross`) or a chevron pointing at the other eye (`chevron`).
struct EyeLook {
  var w = 3.4, h = 6.5, lift = 0.0, wander = 0.0, arc = 0.0, bend = 0.0, cross = 0.0, chevron = 0.0

  static func lerp(_ a: EyeLook, _ b: EyeLook, _ k: Double) -> EyeLook {
    func mix(_ x: Double, _ y: Double) -> Double { x + (y - x) * k }
    return EyeLook(w: mix(a.w, b.w), h: mix(a.h, b.h), lift: mix(a.lift, b.lift), wander: mix(a.wander, b.wander),
                   arc: mix(a.arc, b.arc), bend: mix(a.bend, b.bend), cross: mix(a.cross, b.cross), chevron: mix(a.chevron, b.chevron))
  }

  /// The face for what Wiser is doing, from the user's sticker sheet (3 Dec 2026).
  static func target(_ mode: NotchMode, level: Double, t: Double) -> EyeLook {
    switch mode {
    case .dictating, .listening:
      // Wide awake: tall eyes, taller the louder they speak.
      return EyeLook(w: 3.2, h: 7 + 4 * level)
    case .thinking:
      // Looking up, wandering, the way people look while they work something out.
      return EyeLook(w: 3.6, h: 3.6, lift: -1.3, wander: 1.8 * sin(t * 1.3))
    case .speaking:
      // Happy arcs that rise with its voice.
      return EyeLook(w: 5.2, h: 2.4 + 1.6 * level, lift: -0.6 * level, arc: 1, bend: 1)
    case .saved:
      // The squeeze of a big grin.
      return EyeLook(w: 4.6, h: 6, chevron: 1)
    case .error:
      return EyeLook(w: 4.6, h: 4.6, cross: 1)
    case .idle:
      return EyeLook()
    }
  }
}

/// Chases the face for the mode a little each frame, so one expression melts into the next; blinks now and then.
final class FaceMotion {
  private(set) var look = EyeLook()
  private var lastTime: Double?
  private var nextBlink = 2.5

  func step(to target: EyeLook, at t: Double, canBlink: Bool) -> EyeLook {
    let delta = min(0.05, max(0, t - (lastTime ?? t)))
    lastTime = t
    look = EyeLook.lerp(look, target, 1 - exp(-delta * 16))
    var shown = look
    if canBlink {
      if t > nextBlink + 0.16 { nextBlink = t + 2.8 + 2.4 * abs(sin(t * 7.3)) }
      if t >= nextBlink { shown.h *= 1 - 0.9 * sin(.pi * min(1, (t - nextBlink) / 0.16)) }
    }
    return shown
  }
}

/// Wiser's face, in the mode's colour with a soft glow behind it: no text, no badge.
struct Face: View {
  let mode: NotchMode
  let level: Double
  @State private var motion = FaceMotion()
  private let spacing = 9.0
  private let stroke = 1.7

  var body: some View {
    TimelineView(.animation) { timeline in
      let t = timeline.date.timeIntervalSinceReferenceDate
      let look = motion.step(to: EyeLook.target(mode, level: level, t: t), at: t, canBlink: mode == .dictating || mode == .listening)
      ZStack {
        Canvas { context, size in draw(look, in: context, size: size) }
          .blur(radius: 3.5)
          .opacity(0.7)
        Canvas { context, size in draw(look, in: context, size: size) }
      }
    }
    .frame(width: 22, height: 20)
  }

  private func draw(_ look: EyeLook, in context: GraphicsContext, size: CGSize) {
    let solid = (1 - look.arc) * (1 - look.cross) * (1 - look.chevron)
    let line = look.arc * (1 - look.cross) * (1 - look.chevron)
    let style = StrokeStyle(lineWidth: stroke, lineCap: .round, lineJoin: .round)
    for side in [1.0, -1.0] {
      // side 1 is the left eye; lids and chevrons point toward the nose on both.
      let x = size.width / 2 - side * spacing / 2 + look.wander
      let y = size.height / 2 + look.lift
      var eye = context
      eye.opacity = 1
      if solid > 0.01 && look.h > 0.3 {
        var copy = eye
        copy.opacity = solid
        let rect = CGRect(x: x - look.w / 2, y: y - look.h / 2, width: look.w, height: look.h)
        copy.fill(Path(roundedRect: rect, cornerRadius: min(look.w, look.h) / 2), with: .color(mode.color))
      }
      if line > 0.01 {
        var copy = eye
        copy.opacity = line
        var path = Path()
        let end = y + look.bend * look.h / 2
        let handle = y - look.bend * look.h * 0.85
        path.move(to: CGPoint(x: x - look.w / 2, y: end))
        path.addCurve(to: CGPoint(x: x + look.w / 2, y: end), control1: CGPoint(x: x - look.w / 2, y: handle), control2: CGPoint(x: x + look.w / 2, y: handle))
        copy.stroke(path, with: .color(mode.color), style: style)
      }
      if look.cross > 0.01 {
        var copy = eye
        copy.opacity = look.cross
        let r = max(look.w, look.h) / 2
        var path = Path()
        path.move(to: CGPoint(x: x - r, y: y - r)); path.addLine(to: CGPoint(x: x + r, y: y + r))
        path.move(to: CGPoint(x: x + r, y: y - r)); path.addLine(to: CGPoint(x: x - r, y: y + r))
        copy.stroke(path, with: .color(mode.color), style: style)
      }
      if look.chevron > 0.01 {
        var copy = eye
        copy.opacity = look.chevron * (1 - look.cross)
        let r = max(look.w, look.h) / 2
        var path = Path()
        path.move(to: CGPoint(x: x - side * r / 1.4, y: y - r))
        path.addLine(to: CGPoint(x: x + side * r / 1.4, y: y))
        path.addLine(to: CGPoint(x: x - side * r / 1.4, y: y + r))
        copy.stroke(path, with: .color(mode.color), style: style)
      }
    }
  }
}

/// Four rounded bars: the voice while someone talks, a slow wave while thinking, one settling pulse for a flash.
struct Bars: View {
  let mode: NotchMode
  let level: Double
  private let count = 4
  private let maxHeight: CGFloat = 14
  private let minHeight: CGFloat = 3

  var body: some View {
    TimelineView(.animation) { timeline in
      let t = timeline.date.timeIntervalSinceReferenceDate
      HStack(alignment: .center, spacing: 2) {
        ForEach(0..<count, id: \.self) { index in
          Capsule()
            .fill(mode.color)
            .frame(width: 2.5, height: height(index, t))
        }
      }
    }
    .frame(width: 20, height: maxHeight)
  }

  private func height(_ index: Int, _ t: TimeInterval) -> CGFloat {
    let phase = Double(index) * 0.9
    let unit: Double
    switch mode {
    case .dictating, .listening, .speaking:
      // The voice, with each bar a little out of step so it reads as sound, not a meter.
      let wobble = 0.55 + 0.45 * sin(t * 9 + phase * 1.7)
      unit = max(0.12, min(1, level * 1.6 * wobble + 0.08))
    case .thinking:
      unit = 0.35 + 0.3 * sin(t * 3.2 + phase)
    case .saved:
      unit = 0.5 + 0.4 * sin(t * 6 + phase)
    case .error:
      unit = 0.18
    case .idle:
      unit = 0
    }
    return minHeight + (maxHeight - minHeight) * CGFloat(unit)
  }
}

// MARK: - The notch

struct NotchView: View {
  @ObservedObject var state: NotchState
  let notchWidth: CGFloat
  let height: CGFloat
  /// Each wing: a 20 pt slot with room either side of it.
  static let wing: CGFloat = 40
  /** How far the face and the bars sit in from the flared outer edge, so the curve never crowds them. */
  static let wingInset: CGFloat = 7

  var body: some View {
    let isActive = state.mode != .idle
    let width = notchWidth + (isActive ? (NotchView.wing + NotchView.wingInset) * 2 : 0)
    ZStack {
      NotchShape()
        .fill(Color.black)
        .overlay(
          // The light inside the bottom corners and along the bottom edge, never spilling outside the shape.
          ZStack {
            RadialGradient(colors: [state.mode.color.opacity(0.45), .clear], center: .bottomLeading, startRadius: 0, endRadius: height * 1.2)
            RadialGradient(colors: [state.mode.color.opacity(0.45), .clear], center: .bottomTrailing, startRadius: 0, endRadius: height * 1.2)
            LinearGradient(colors: [.clear, state.mode.color.opacity(0.22)], startPoint: .center, endPoint: .bottom)
          }
          .opacity(isActive ? 1 : 0)
          .clipShape(NotchShape())
        )
      HStack(spacing: 0) {
        Face(mode: state.mode, level: state.level)
          .frame(width: NotchView.wing)
          .padding(.leading, NotchView.wingInset)
        Spacer(minLength: notchWidth)
        Bars(mode: state.mode, level: state.level)
          .frame(width: NotchView.wing)
          .padding(.trailing, NotchView.wingInset)
      }
      .opacity(isActive ? 1 : 0)
      .blur(radius: isActive ? 0 : 6)
    }
    .frame(width: width, height: height)
    // Fully gone at rest, so nothing ever shows where there is no hardware notch to hide it.
    .opacity(isActive ? 1 : 0)
    .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top)
  }
}

// MARK: - The panel: over the menu bar, never focused, never clicked

final class NotchPanel: NSPanel {
  override var canBecomeKey: Bool { false }
  override var canBecomeMain: Bool { false }
}

final class NotchController {
  private let state = NotchState()
  private var panel: NotchPanel?

  func start() {
    place()
    NotificationCenter.default.addObserver(forName: NSApplication.didChangeScreenParametersNotification, object: nil, queue: .main) { [weak self] _ in
      self?.place()
    }
  }

  /// Over the notch of the screen that has one; else a pill at the top centre of the main screen.
  private func place() {
    let notched = NSScreen.screens.first { $0.safeAreaInsets.top > 0 }
    guard let screen = notched ?? NSScreen.main ?? NSScreen.screens.first else { return }
    let notchWidth: CGFloat
    let height: CGFloat
    if let notched, let left = notched.auxiliaryTopLeftArea, let right = notched.auxiliaryTopRightArea {
      notchWidth = notched.frame.width - left.width - right.width
      height = notched.safeAreaInsets.top
    } else {
      notchWidth = 120
      height = max(24, NSStatusBar.system.thickness)
    }
    let panelWidth = notchWidth + (NotchView.wing + NotchView.wingInset) * 2
    let frame = NSRect(x: screen.frame.midX - panelWidth / 2, y: screen.frame.maxY - height, width: panelWidth, height: height)

    let panel = self.panel ?? NotchPanel(contentRect: frame, styleMask: [.borderless, .nonactivatingPanel], backing: .buffered, defer: false)
    panel.isFloatingPanel = true
    panel.isOpaque = false
    panel.backgroundColor = .clear
    panel.hasShadow = false
    panel.ignoresMouseEvents = true
    panel.level = NSWindow.Level(rawValue: NSWindow.Level.mainMenu.rawValue + 3)
    panel.collectionBehavior = [.canJoinAllSpaces, .stationary, .fullScreenAuxiliary, .ignoresCycle]
    panel.contentView = NSHostingView(rootView: NotchView(state: state, notchWidth: notchWidth, height: height))
    panel.setFrame(frame, display: true)
    panel.orderFrontRegardless()
    self.panel = panel
  }

  func handle(_ line: String) {
    let parts = line.trimmingCharacters(in: .whitespacesAndNewlines).split(separator: " ", maxSplits: 1).map(String.init)
    guard parts.count == 2 else { return }
    switch parts[0] {
    case "mode":
      if let mode = NotchMode(rawValue: parts[1]), mode.flashSeconds == nil { state.set(mode) }
    case "flash":
      if let mode = NotchMode(rawValue: parts[1]), mode.flashSeconds != nil { state.flash(mode) }
    case "level":
      if let loudness = Double(parts[1]) { state.hear(loudness) }
    case "capture":
      panel?.sharingType = parts[1] == "hide" ? .none : .readOnly
    default:
      break
    }
  }
}

// MARK: - Run

let app = NSApplication.shared
app.setActivationPolicy(.accessory)
let controller = NotchController()
controller.start()

// Lines from Wiser; when it goes away, so does the notch.
var pending = ""
FileHandle.standardInput.readabilityHandler = { handle in
  let data = handle.availableData
  if data.isEmpty {
    DispatchQueue.main.async { exit(0) }
    return
  }
  pending += String(decoding: data, as: UTF8.self)
  var lines: [String] = []
  while let newline = pending.firstIndex(of: "\n") {
    lines.append(String(pending[..<newline]))
    pending = String(pending[pending.index(after: newline)...])
  }
  DispatchQueue.main.async { lines.forEach(controller.handle) }
}
app.run()
