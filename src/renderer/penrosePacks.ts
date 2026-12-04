import type { PenrosePackId } from '../shared/ipc'
import { PENROSE_DOMAINS } from '../shared/penroseDomains'

export interface PenrosePack {
  domain: string
  style: string
  summary: string
}


const GEOMETRY_STYLE = `canvas {
  width = 800
  height = 500
}

colors {
  primary = rgba(0.961, 0.961, 0.969, 1.0)
  secondary = rgba(0.596, 0.596, 0.616, 1.0)
  bgStroke = rgba(0.067, 0.071, 0.078, 1.0)
  blue = rgba(0.039, 0.518, 1.0, 1.0)
  blueFill = rgba(0.039, 0.518, 1.0, 0.16)
  green = rgba(0.188, 0.820, 0.345, 1.0)
  orange = rgba(1.0, 0.624, 0.039, 1.0)
  cyan = rgba(0.392, 0.824, 1.0, 1.0)
  purple = rgba(0.749, 0.353, 0.949, 1.0)
  purpleFill = rgba(0.749, 0.353, 0.949, 0.14)
}

forall Point p {
  vec2 p.pos = (?, ?)
  ensure inRange(p.pos[0], -310, 310)
  ensure inRange(p.pos[1], -180, 180)
  p.icon = Circle {
    center: p.pos
    r: 4.5
    fillColor: colors.primary
    strokeColor: colors.bgStroke
    strokeWidth: 1.5
    ensureOnCanvas: true
  }
}

forall Point p; Point q {
  ensure greaterThan(vdist(p.pos, q.pos), 36)
  encourage notTooClose(p.icon, q.icon, 55)
}

forall Point m; Point a; Point b
where m := Midpoint(a, b) {
  override m.pos = midpoint(a.pos, b.pos)
}

forall Point p
where p has math label {
  p.text = Equation {
    string: p.label
    fillColor: colors.primary
    fontSize: "17px"
  }
  ensure disjoint(p.icon, p.text, 5)
  encourage near(p.icon, p.text, 18)
  ensure onCanvas(p.text, canvas.width, canvas.height)
}

forall Point p
where p has text label {
  p.text = Text {
    string: p.label
    fillColor: colors.primary
    fontSize: "15px"
    fontFamily: "system-ui, -apple-system, sans-serif"
  }
  ensure disjoint(p.icon, p.text, 5)
  encourage near(p.icon, p.text, 18)
  ensure onCanvas(p.text, canvas.width, canvas.height)
}

forall Line l {
  vec2 l.p1 = (?, ?)
  vec2 l.p2 = (?, ?)
  ensure inRange(l.p1[0], -300, 300)
  ensure inRange(l.p1[1], -170, 170)
  ensure inRange(l.p2[0], -300, 300)
  ensure inRange(l.p2[1], -170, 170)
  ensure greaterThan(vdist(l.p1, l.p2), 45)
  vec2 l.dir = normalize(l.p2 - l.p1)
  vec2 l.startPt = l.p1 - 45 * l.dir
  vec2 l.endPt = l.p2 + 45 * l.dir
  l.icon = Line {
    start: l.startPt
    end: l.endPt
    strokeColor: colors.secondary
    strokeWidth: 2
    startArrowhead: "straight"
    endArrowhead: "straight"
    startArrowheadSize: 0.65
    endArrowheadSize: 0.65
    ensureOnCanvas: true
  }
}

forall Line l; Point p; Point q
where l := MakeLine(p, q) {
  override l.p1 = p.pos
  override l.p2 = q.pos
}

forall Segment s {
  override s.startPt = s.p1
  override s.endPt = s.p2
  override s.icon = Line {
    start: s.startPt
    end: s.endPt
    strokeColor: colors.primary
    strokeWidth: 2.25
    ensureOnCanvas: true
  }
}

forall Segment s; Point p; Point q
where s := MakeSegment(p, q) {
  override s.p1 = p.pos
  override s.p2 = q.pos
}

forall Segment s
where s has math label {
  s.text = Equation {
    string: s.label
    center: midpointOffset(s.icon, 16)
    fillColor: colors.cyan
    fontSize: "15px"
  }
  ensure onCanvas(s.text, canvas.width, canvas.height)
}

forall Segment s
where s has text label {
  s.text = Text {
    string: s.label
    center: midpointOffset(s.icon, 16)
    fillColor: colors.cyan
    fontSize: "14px"
    fontFamily: "system-ui, -apple-system, sans-serif"
  }
  ensure onCanvas(s.text, canvas.width, canvas.height)
}

forall Ray r {
  override r.startPt = r.p1
  override r.endPt = r.p2 + 45 * r.dir
  override r.icon = Line {
    start: r.startPt
    end: r.endPt
    strokeColor: colors.primary
    strokeWidth: 2
    endArrowhead: "straight"
    endArrowheadSize: 0.65
    ensureOnCanvas: true
  }
}

forall Ray r; Point p; Point q
where r := MakeRay(p, q) {
  override r.p1 = p.pos
  override r.p2 = q.pos
}

forall Circle c {
  vec2 c.center = (?, ?)
  scalar c.radius = ?
  ensure inRange(c.radius, 42, 165)
  c.icon = Circle {
    center: c.center
    r: c.radius
    fillColor: colors.blueFill
    strokeColor: colors.blue
    strokeWidth: 2.2
    ensureOnCanvas: true
  }
}

forall Circle c; Point p
where c := MakeCircle(p) {
  override c.center = p.pos
}

forall Circle c
where c has math label {
  c.text = Equation {
    string: c.label
    fillColor: colors.blue
    fontSize: "16px"
  }
  ensure disjoint(c.icon, c.text, 6)
  encourage near(c.icon, c.text, 16)
  ensure onCanvas(c.text, canvas.width, canvas.height)
}

forall Circle c
where c has text label {
  c.text = Text {
    string: c.label
    fillColor: colors.blue
    fontSize: "14px"
    fontFamily: "system-ui, -apple-system, sans-serif"
  }
  ensure disjoint(c.icon, c.text, 6)
  encourage near(c.icon, c.text, 16)
  ensure onCanvas(c.text, canvas.width, canvas.height)
}

forall Triangle t {
  vec2 t.a = (?, ?)
  vec2 t.b = (?, ?)
  vec2 t.c = (?, ?)
  ensure greaterThan(abs(cross2D(t.b - t.a, t.c - t.a)), 9000)
  t.icon = Polygon {
    points: [t.a, t.b, t.c]
    fillColor: colors.blueFill
    strokeColor: colors.blue
    strokeWidth: 2.25
    ensureOnCanvas: true
  }
}

forall Triangle t; Point p; Point q; Point r
where t := MakeTriangle(p, q, r) {
  override t.a = p.pos
  override t.b = q.pos
  override t.c = r.pos
}

forall Angle ang {
  vec2 ang.a = (?, ?)
  vec2 ang.b = (?, ?)
  vec2 ang.c = (?, ?)
  scalar ang.r = 24
  vec2 ang.pStart = ang.b + ang.r * normalize(ang.a - ang.b)
  vec2 ang.pEnd = ang.b + ang.r * normalize(ang.c - ang.b)
  ang.icon = Path {
    d: arc("open", ang.pStart, ang.pEnd, (ang.r, ang.r), 0, 0, arcSweepFlag(ang.b, ang.pStart, ang.pEnd))
    strokeColor: colors.orange
    strokeWidth: 2
    fillColor: none()
  }
}

forall Angle ang; Point p; Point q; Point r
where ang := MakeAngle(p, q, r) {
  override ang.a = p.pos
  override ang.b = q.pos
  override ang.c = r.pos
}

forall Angle ang
where ang has math label {
  vec2 midDir = normalize(normalize(ang.a - ang.b) + normalize(ang.c - ang.b))
  ang.text = Equation {
    string: ang.label
    center: ang.b + 40 * midDir
    fillColor: colors.orange
    fontSize: "15px"
  }
  ensure onCanvas(ang.text, canvas.width, canvas.height)
}

forall Angle ang
where ang has text label {
  vec2 midDir = normalize(normalize(ang.a - ang.b) + normalize(ang.c - ang.b))
  ang.text = Text {
    string: ang.label
    center: ang.b + 40 * midDir
    fillColor: colors.orange
    fontSize: "14px"
    fontFamily: "system-ui, -apple-system, sans-serif"
  }
  ensure onCanvas(ang.text, canvas.width, canvas.height)
}

forall Point a; Point b; Point c
where Collinear(a, b, c) {
  ensure collinear(a.pos, b.pos, c.pos)
}

forall Point p; Circle c
where OnCircle(p, c) {
  ensure equal(vdist(p.pos, c.center), c.radius)
}

forall Point a; Point b; Point c
where RightAngle(a, b, c) {
  ensure perpendicular(a.pos, b.pos, c.pos)
  vec2 u = 16 * normalize(a.pos - b.pos)
  vec2 v = 16 * normalize(c.pos - b.pos)
  Polyline raMark = Polyline {
    points: [b.pos + u, b.pos + u + v, b.pos + v]
    strokeColor: colors.orange
    strokeWidth: 2
    fillColor: none()
  }
}

forall Line l1; Line l2
where Perpendicular(l1, l2) {
  ensure equal(dot(l1.dir, l2.dir), 0)
}

forall Line l1; Line l2
where Parallel(l1, l2) {
  ensure equal(cross2D(l1.dir, l2.dir), 0)
}

forall Segment s1; Segment s2
where EqualLength(s1, s2) {
  ensure equal(vdist(s1.p1, s1.p2), vdist(s2.p1, s2.p2))
  vec2 n1 = 6 * rot90(s1.dir)
  vec2 m1 = midpoint(s1.p1, s1.p2)
  Line tick1 = Line {
    start: m1 - n1
    end: m1 + n1
    strokeColor: colors.green
    strokeWidth: 2
  }
  vec2 n2 = 6 * rot90(s2.dir)
  vec2 m2 = midpoint(s2.p1, s2.p2)
  Line tick2 = Line {
    start: m2 - n2
    end: m2 + n2
    strokeColor: colors.green
    strokeWidth: 2
  }
}

forall Angle a1; Angle a2
where EqualAngle(a1, a2) {
  ensure equal(angleBetween(a1.a - a1.b, a1.c - a1.b), angleBetween(a2.a - a2.b, a2.c - a2.b))
}

forall Line l; Circle c
where Tangent(l, c) {
  ensure equal(abs(cross2D(l.dir, c.center - l.p1)), c.radius)
}

forall Circle c; Triangle t
where Incircle(c, t) {
  override c.center = incenter(t.a, t.b, t.c)
  override c.radius = inradius(t.a, t.b, t.c)
  override c.icon.strokeColor = colors.green
  override c.icon.fillColor = none()
}

forall Circle c; Triangle t
where Circumcircle(c, t) {
  override c.center = circumcenter(t.a, t.b, t.c)
  override c.radius = circumradius(t.a, t.b, t.c)
  override c.icon.strokeColor = colors.purple
  override c.icon.fillColor = colors.purpleFill
}
`


const VECTORS_STYLE = `canvas {
  width = 800
  height = 500
}

colors {
  primary = rgba(0.961, 0.961, 0.969, 1.0)
  secondary = rgba(0.596, 0.596, 0.616, 1.0)
  muted = rgba(0.596, 0.596, 0.616, 0.45)
  blue = rgba(0.039, 0.518, 1.0, 1.0)
  green = rgba(0.188, 0.820, 0.345, 1.0)
  orange = rgba(1.0, 0.624, 0.039, 1.0)
  red = rgba(1.0, 0.216, 0.373, 1.0)
  cyan = rgba(0.392, 0.824, 1.0, 1.0)
  purple = rgba(0.749, 0.353, 0.949, 1.0)
  purpleFill = rgba(0.749, 0.353, 0.949, 0.22)
}

forall Point p {
  vec2 p.pos = (?, ?)
  ensure inRange(p.pos[0], -300, 300)
  ensure inRange(p.pos[1], -170, 170)
  p.icon = Circle {
    center: p.pos
    r: 3.5
    fillColor: colors.primary
    ensureOnCanvas: true
  }
}

forall Point p
where Origin(p) {
  override p.pos = (0, 0)
  p.ring = Circle {
    center: p.pos
    r: 8
    fillColor: none()
    strokeColor: colors.secondary
    strokeWidth: 1.2
  }
}

forall Point p
where p has math label {
  p.text = Equation {
    string: p.label
    fillColor: colors.primary
    fontSize: "16px"
  }
  ensure disjoint(p.icon, p.text, 5)
  encourage near(p.icon, p.text, 16)
  ensure onCanvas(p.text, canvas.width, canvas.height)
}

forall Point p
where p has text label {
  p.text = Text {
    string: p.label
    fillColor: colors.primary
    fontSize: "14px"
    fontFamily: "system-ui, -apple-system, sans-serif"
  }
  ensure disjoint(p.icon, p.text, 5)
  encourage near(p.icon, p.text, 16)
  ensure onCanvas(p.text, canvas.width, canvas.height)
}

forall Axis a {
  vec2 a.center = (?, ?)
  scalar a.angle = ?
  ensure inRange(a.center[0], -120, 120)
  ensure inRange(a.center[1], -100, 100)
  vec2 a.dir = (cos(a.angle), sin(a.angle))
  a.icon = Line {
    start: a.center - 260 * a.dir
    end: a.center + 260 * a.dir
    strokeColor: colors.muted
    strokeWidth: 1.5
    strokeStyle: "dashed"
    ensureOnCanvas: true
  }
}

forall Axis a
where Horizontal(a) {
  override a.angle = 0
}

forall Axis a
where Vertical(a) {
  override a.angle = MathPI() / 2
}

forall Body b {
  vec2 b.pos = (?, ?)
  scalar b.rot = 0
  ensure inRange(b.pos[0], -160, 160)
  ensure inRange(b.pos[1], -100, 100)
  b.icon = Rectangle {
    center: b.pos
    width: 84
    height: 52
    cornerRadius: 8
    rotation: b.rot
    fillColor: colors.purpleFill
    strokeColor: colors.purple
    strokeWidth: 2.2
    ensureOnCanvas: true
  }
}

forall Body b
where b has math label {
  b.text = Equation {
    string: b.label
    center: b.pos
    fillColor: colors.primary
    fontSize: "16px"
  }
}

forall Body b
where b has text label {
  b.text = Text {
    string: b.label
    center: b.pos
    fillColor: colors.primary
    fontSize: "14px"
    fontFamily: "system-ui, -apple-system, sans-serif"
  }
}

forall Body b; Axis a
where Incline(b, a) {
  override a.angle = 0
  override a.center = (0, -90)
  scalar incDeg = 28
  scalar incRad = toRadians(incDeg)
  vec2 slopeDir = (cos(incRad), sin(incRad))
  vec2 slopeNorm = (-sin(incRad), cos(incRad))
  override b.rot = -incDeg
  override b.pos = (-20, -10)
  vec2 rampBase = b.pos - 26 * slopeNorm
  Line ramp = Line {
    start: rampBase - 180 * slopeDir
    end: rampBase + 180 * slopeDir
    strokeColor: colors.secondary
    strokeWidth: 2.2
    ensureOnCanvas: true
  }
}

forall Vector v {
  vec2 v.tail = (?, ?)
  vec2 v.head = (?, ?)
  ensure inRange(v.tail[0], -290, 290)
  ensure inRange(v.tail[1], -165, 165)
  ensure inRange(v.head[0], -290, 290)
  ensure inRange(v.head[1], -165, 165)
  vec2 v.vec = v.head - v.tail
  ensure greaterThan(norm(v.vec), 45)
  v.icon = Line {
    start: v.tail
    end: v.head
    strokeColor: colors.blue
    strokeWidth: 2.5
    endArrowhead: "straight"
    endArrowheadSize: 0.75
    ensureOnCanvas: true
  }
}

forall Vector v; Point p; Point q
where v := MakeVector(p, q) {
  override v.tail = p.pos
  override v.head = q.pos
}

forall Vector v; Vector u; Vector w
where v := Add(u, w) {
  override v.tail = u.tail
  override v.head = u.tail + u.vec + w.vec
  override v.icon.strokeColor = colors.green
  Line guide1 = Line {
    start: u.head
    end: v.head
    strokeColor: colors.muted
    strokeWidth: 1.5
    strokeStyle: "dashed"
  }
  Line guide2 = Line {
    start: w.head
    end: v.head
    strokeColor: colors.muted
    strokeWidth: 1.5
    strokeStyle: "dashed"
  }
}

forall Vector v; Number k; Vector u
where v := Scale(k, u) {
  override v.tail = u.tail
  override v.head = u.tail + k * u.vec
  override v.icon.strokeColor = colors.orange
}

forall Vector v; Vector u
where v := Neg(u) {
  override v.tail = u.tail
  override v.head = u.tail - u.vec
  override v.icon.strokeColor = colors.red
}

forall Vector v; Vector u; Vector w
where v := Project(u, w) {
  override v.tail = w.tail
  vec2 wUnit = normalize(w.vec)
  override v.head = w.tail + dot(u.vec, wUnit) * wUnit
  override v.icon.strokeColor = colors.cyan
  Line drop = Line {
    start: u.head
    end: v.head
    strokeColor: colors.secondary
    strokeWidth: 1.5
    strokeStyle: "dashed"
  }
}

forall Vector v
where v has math label {
  v.text = Equation {
    string: v.label
    center: midpointOffset(v.icon, 18)
    fillColor: colors.primary
    fontSize: "16px"
  }
  ensure onCanvas(v.text, canvas.width, canvas.height)
}

forall Vector v
where v has text label {
  v.text = Text {
    string: v.label
    center: midpointOffset(v.icon, 18)
    fillColor: colors.primary
    fontSize: "14px"
    fontFamily: "system-ui, -apple-system, sans-serif"
  }
  ensure onCanvas(v.text, canvas.width, canvas.height)
}

forall Angle ang {
  vec2 ang.a = (?, ?)
  vec2 ang.b = (?, ?)
  vec2 ang.c = (?, ?)
  scalar ang.r = 26
  vec2 ang.pStart = ang.b + ang.r * normalize(ang.a - ang.b)
  vec2 ang.pEnd = ang.b + ang.r * normalize(ang.c - ang.b)
  ang.icon = Path {
    d: arc("open", ang.pStart, ang.pEnd, (ang.r, ang.r), 0, 0, arcSweepFlag(ang.b, ang.pStart, ang.pEnd))
    strokeColor: colors.orange
    strokeWidth: 2
    fillColor: none()
  }
}

forall Angle ang; Vector u; Vector w
where ang := AngleBetween(u, w) {
  override ang.a = u.head
  override ang.b = u.tail
  override ang.c = u.tail + w.vec
}

forall Angle ang
where ang has math label {
  vec2 midDir = normalize(unitVector(ang.a - ang.b) + unitVector(ang.c - ang.b))
  ang.text = Equation {
    string: ang.label
    center: ang.b + 42 * midDir
    fillColor: colors.orange
    fontSize: "15px"
  }
  ensure onCanvas(ang.text, canvas.width, canvas.height)
}

forall Angle ang
where ang has text label {
  vec2 midDir = normalize(unitVector(ang.a - ang.b) + unitVector(ang.c - ang.b))
  ang.text = Text {
    string: ang.label
    center: ang.b + 42 * midDir
    fillColor: colors.orange
    fontSize: "14px"
    fontFamily: "system-ui, -apple-system, sans-serif"
  }
  ensure onCanvas(ang.text, canvas.width, canvas.height)
}

forall Vector v; Body b
where OnBody(v, b) {
  override v.tail = b.pos
}

forall Vector u; Vector w
where TailToTip(u, w) {
  ensure equal(u.head[0], w.tail[0])
  ensure equal(u.head[1], w.tail[1])
}

forall Vector u; Vector w
where SameOrigin(u, w) {
  ensure equal(u.tail[0], w.tail[0])
  ensure equal(u.tail[1], w.tail[1])
}

forall Vector u; Vector w
where Perpendicular(u, w) {
  ensure equal(dot(u.vec, w.vec), 0)
}

forall Vector u; Vector w
where Parallel(u, w) {
  ensure equal(cross2D(u.vec, w.vec), 0)
}
`


const SETS_STYLE = `canvas {
  width = 800
  height = 500
}

colors {
  primary = rgba(0.961, 0.961, 0.969, 1.0)
  secondary = rgba(0.596, 0.596, 0.616, 1.0)
  blue = rgba(0.039, 0.518, 1.0, 1.0)
  blueFill = rgba(0.039, 0.518, 1.0, 0.18)
  cyanFill = rgba(0.392, 0.824, 1.0, 0.18)
  orange = rgba(1.0, 0.624, 0.039, 1.0)
  orangeFill = rgba(1.0, 0.624, 0.039, 0.18)
}

forall Set s {
  vec2 s.center = (?, ?)
  scalar s.r = ?
  ensure inRange(s.r, 55, 155)
  s.icon = Circle {
    center: s.center
    r: s.r
    fillColor: colors.blueFill
    strokeColor: colors.blue
    strokeWidth: 2.2
    ensureOnCanvas: true
  }
}

forall Set s
where s has math label {
  s.text = Equation {
    string: s.label
    center: (s.center[0], s.center[1] + s.r + 14)
    fillColor: colors.primary
    fontSize: "17px"
  }
  ensure onCanvas(s.text, canvas.width, canvas.height)
}

forall Set s
where s has text label {
  s.text = Text {
    string: s.label
    center: (s.center[0], s.center[1] + s.r + 14)
    fillColor: colors.primary
    fontSize: "15px"
    fontFamily: "system-ui, -apple-system, sans-serif"
  }
  ensure onCanvas(s.text, canvas.width, canvas.height)
}

forall Set s; Set a; Set b
where s := Union(a, b) {
  ensure contains(s.icon, a.icon, 10)
  ensure contains(s.icon, b.icon, 10)
  override s.icon.fillColor = none()
  override s.icon.strokeColor = colors.secondary
  override s.icon.strokeStyle = "dashed"
}

forall Set s; Set a; Set b
where s := Intersect(a, b) {
  ensure contains(a.icon, s.icon, 4)
  ensure contains(b.icon, s.icon, 4)
  override s.icon.fillColor = colors.cyanFill
  override s.icon.strokeStyle = "dashed"
}

forall Set s; Set a; Set b
where s := Diff(a, b) {
  ensure contains(a.icon, s.icon, 4)
  ensure disjoint(b.icon, s.icon, 4)
  override s.icon.fillColor = colors.orangeFill
  override s.icon.strokeColor = colors.orange
  override s.icon.strokeStyle = "dashed"
}

forall Element e {
  vec2 e.pos = (?, ?)
  ensure inRange(e.pos[0], -300, 300)
  ensure inRange(e.pos[1], -170, 170)
  e.icon = Circle {
    center: e.pos
    r: 4
    fillColor: colors.primary
    ensureOnCanvas: true
  }
}

forall Element e; Element f {
  ensure disjoint(e.icon, f.icon, 26)
}

forall Element e
where e has math label {
  e.text = Equation {
    string: e.label
    fillColor: colors.primary
    fontSize: "15px"
  }
  ensure disjoint(e.icon, e.text, 5)
  encourage near(e.icon, e.text, 14)
  ensure onCanvas(e.text, canvas.width, canvas.height)
}

forall Element e
where e has text label {
  e.text = Text {
    string: e.label
    fillColor: colors.primary
    fontSize: "14px"
    fontFamily: "system-ui, -apple-system, sans-serif"
  }
  ensure disjoint(e.icon, e.text, 5)
  encourage near(e.icon, e.text, 14)
  ensure onCanvas(e.text, canvas.width, canvas.height)
}

forall Set a; Set b
where Subset(a, b) {
  ensure contains(b.icon, a.icon, 18)
}

forall Set a; Set b
where Disjoint(a, b) {
  ensure disjoint(a.icon, b.icon, 26)
}

forall Set a; Set b
where Intersecting(a, b) {
  ensure overlapping(a.icon, b.icon, 32)
  ensure greaterThan(vdist(a.center, b.center), abs(a.r - b.r) + 28)
}

forall Set a; Set b
where Equal(a, b) {
  ensure equal(a.center[0], b.center[0])
  ensure equal(a.center[1], b.center[1])
  ensure equal(a.r, b.r)
}

forall Element e; Set s
where In(e, s) {
  ensure contains(s.icon, e.icon, 14)
}

forall Element e; Set s
where NotIn(e, s) {
  ensure disjoint(s.icon, e.icon, 20)
}
`


const GRAPHS_STYLE = `canvas {
  width = 800
  height = 500
}

colors {
  primary = rgba(0.961, 0.961, 0.969, 1.0)
  secondary = rgba(0.596, 0.596, 0.616, 1.0)
  nodeFill = rgba(0.110, 0.110, 0.118, 1.0)
  blue = rgba(0.039, 0.518, 1.0, 1.0)
  blueFill = rgba(0.039, 0.518, 1.0, 0.22)
  green = rgba(0.188, 0.820, 0.345, 1.0)
  greenFill = rgba(0.188, 0.820, 0.345, 0.20)
  orange = rgba(1.0, 0.624, 0.039, 1.0)
  cyan = rgba(0.392, 0.824, 1.0, 1.0)
}

forall Node n {
  vec2 n.pos = (?, ?)
  scalar n.r = 24
  ensure inRange(n.pos[0], -300, 300)
  ensure inRange(n.pos[1], -170, 170)
  n.icon = Circle {
    center: n.pos
    r: n.r
    fillColor: colors.nodeFill
    strokeColor: colors.primary
    strokeWidth: 2
    ensureOnCanvas: true
  }
}

forall Node u; Node v {
  ensure greaterThan(vdist(u.pos, v.pos), 96)
}

forall StartNode n {
  override n.icon.strokeColor = colors.green
  override n.icon.fillColor = colors.greenFill
  Line entryArrow = Line {
    start: n.pos - (56, 0)
    end: n.pos - (n.r + 3, 0)
    strokeColor: colors.green
    strokeWidth: 2.2
    endArrowhead: "straight"
    endArrowheadSize: 0.7
    ensureOnCanvas: true
  }
}

forall AcceptNode n {
  override n.icon.strokeColor = colors.cyan
  Circle outerRing = Circle {
    center: n.pos
    r: n.r + 5
    fillColor: none()
    strokeColor: colors.cyan
    strokeWidth: 1.8
    ensureOnCanvas: true
  }
}

forall HighlightNode n {
  override n.icon.strokeColor = colors.blue
  override n.icon.fillColor = colors.blueFill
}

forall Node n
where n has math label {
  n.text = Equation {
    string: n.label
    center: n.pos
    fillColor: colors.primary
    fontSize: "16px"
  }
}

forall Node n
where n has text label {
  n.text = Text {
    string: n.label
    center: n.pos
    fillColor: colors.primary
    fontSize: "14px"
    fontFamily: "system-ui, -apple-system, sans-serif"
  }
}

forall Edge e {
  vec2 e.labelPos = (0, 0)
  e.icon = Line {
    start: (0, 0)
    end: (1, 0)
    strokeColor: colors.secondary
    strokeWidth: 2
  }
}

forall Edge e; Node u; Node v
where e := DirectedEdge(u, v) {
  vec2 dir = normalize(v.pos - u.pos)
  vec2 startPt = u.pos + (u.r + 2) * dir
  vec2 endPt = v.pos - (v.r + 3) * dir
  override e.labelPos = midpoint(startPt, endPt) + 14 * rot90(dir)
  override e.icon = Line {
    start: startPt
    end: endPt
    strokeColor: colors.secondary
    strokeWidth: 2
    endArrowhead: "straight"
    endArrowheadSize: 0.7
  }
}

forall Edge e; Node u; Node v
where e := UndirectedEdge(u, v) {
  vec2 dir = normalize(v.pos - u.pos)
  vec2 startPt = u.pos + (u.r + 2) * dir
  vec2 endPt = v.pos - (v.r + 2) * dir
  override e.labelPos = midpoint(startPt, endPt) + 14 * rot90(dir)
  override e.icon = Line {
    start: startPt
    end: endPt
    strokeColor: colors.secondary
    strokeWidth: 2
  }
}

forall Edge e; Node u
where e := SelfLoop(u) {
  vec2 p0 = u.pos + (-14, u.r - 2)
  vec2 c1 = u.pos + (-28, u.r + 40)
  vec2 c2 = u.pos + (28, u.r + 40)
  vec2 p1 = u.pos + (14, u.r - 2)
  override e.labelPos = u.pos + (0, u.r + 42)
  override e.icon = Path {
    d: cubicCurveFromPoints("open", [p0, c1, c2, p1])
    strokeColor: colors.secondary
    strokeWidth: 2
    fillColor: none()
    endArrowhead: "straight"
    endArrowheadSize: 0.7
  }
}

forall Edge e
where HighlightEdge(e) {
  override e.icon.strokeColor = colors.orange
  override e.icon.strokeWidth = 2.8
}

forall Edge e
where e has math label {
  e.text = Equation {
    string: e.label
    center: e.labelPos
    fillColor: colors.primary
    fontSize: "14px"
  }
  ensure onCanvas(e.text, canvas.width, canvas.height)
}

forall Edge e
where e has text label {
  e.text = Text {
    string: e.label
    center: e.labelPos
    fillColor: colors.primary
    fontSize: "13px"
    fontFamily: "system-ui, -apple-system, sans-serif"
  }
  ensure onCanvas(e.text, canvas.width, canvas.height)
}

forall Node u; Node v
where Above(u, v) {
  ensure greaterThan(u.pos[1], v.pos[1] + 70)
}

forall Node u; Node v
where Below(u, v) {
  ensure lessThan(u.pos[1], v.pos[1] - 70)
}

forall Node u; Node v
where LeftOf(u, v) {
  ensure lessThan(u.pos[0], v.pos[0] - 90)
}

forall Node u; Node v
where Connected(u, v) {
  encourage near(u.icon, v.icon, 130)
}
`

export const PENROSE_PACKS: Record<PenrosePackId, PenrosePack> = {
  geometry: {
    domain: PENROSE_DOMAINS.geometry,
    style: GEOMETRY_STYLE,
    summary: 'Euclidean geometry: points, segments, lines, rays, triangles, circles, angles, tangents, midpoints, incircles, circumcircles.'
  },
  vectors: {
    domain: PENROSE_DOMAINS.vectors,
    style: VECTORS_STYLE,
    summary: 'Vectors and physics: vector addition, scaling, negation, projection, angles, axes, bodies, inclines.'
  },
  sets: {
    domain: PENROSE_DOMAINS.sets,
    style: SETS_STYLE,
    summary: 'Sets and Venn diagrams: subsets, disjoint/intersecting/equal sets, membership, union, intersection, difference.'
  },
  graphs: {
    domain: PENROSE_DOMAINS.graphs,
    style: GRAPHS_STYLE,
    summary: 'Graphs and state machines: nodes, start/accept/highlight states, directed/undirected edges, self-loops, layout predicates.'
  }
}

export function getPenrosePack(packId: string): PenrosePack | null {
  if (packId === 'geometry' || packId === 'vectors' || packId === 'sets' || packId === 'graphs') {
    return PENROSE_PACKS[packId]
  }
  return null
}
