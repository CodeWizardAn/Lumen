/**
 * What each Penrose pack lets a drawing say: its types, constructors, functions and predicates. One copy, read by the
 * app (penrosePacks.ts pairs each with the style that draws it) and by the server (penroseCheck.ts checks a drawing
 * against it before it is sent, so a program that can't compile is fixed rather than shown as an error).
 */

const GEOMETRY_DOMAIN = `-- Euclidean geometry domain
type Point
type Line
type Segment <: Line
type Ray <: Line
type Circle
type Triangle
type Angle

constructor MakeSegment(Point p, Point q) -> Segment
constructor MakeLine(Point p, Point q) -> Line
constructor MakeRay(Point p, Point q) -> Ray
constructor MakeCircle(Point c) -> Circle
constructor MakeTriangle(Point a, Point b, Point c) -> Triangle
constructor MakeAngle(Point a, Point b, Point c) -> Angle
function Midpoint(Point a, Point b) -> Point

predicate Collinear(Point a, Point b, Point c)
predicate OnCircle(Point p, Circle c)
predicate RightAngle(Point a, Point b, Point c)
predicate Perpendicular(Line l1, Line l2)
predicate Parallel(Line l1, Line l2)
predicate EqualLength(Segment s1, Segment s2)
predicate EqualAngle(Angle a1, Angle a2)
predicate Tangent(Line l, Circle c)
predicate Incircle(Circle c, Triangle t)
predicate Circumcircle(Circle c, Triangle t)
`

const VECTORS_DOMAIN = `-- Vectors and physics domain
type Point
type Vector
type Axis
type Body
type Angle

constructor MakeVector(Point tail, Point head) -> Vector
function Add(Vector u, Vector v) -> Vector
function Scale(Number k, Vector v) -> Vector
function Neg(Vector v) -> Vector
function Project(Vector u, Vector v) -> Vector
function AngleBetween(Vector u, Vector v) -> Angle

predicate Origin(Point p)
predicate OnBody(Vector v, Body b)
predicate TailToTip(Vector u, Vector v)
predicate SameOrigin(Vector u, Vector v)
predicate Perpendicular(Vector u, Vector v)
predicate Parallel(Vector u, Vector v)
predicate Horizontal(Axis a)
predicate Vertical(Axis a)
predicate Incline(Body b, Axis a)
`

const SETS_DOMAIN = `-- Sets and Venn diagrams domain
type Set
type Element

function Union(Set a, Set b) -> Set
function Intersect(Set a, Set b) -> Set
function Diff(Set a, Set b) -> Set

predicate Subset(Set a, Set b)
predicate Disjoint(Set a, Set b)
predicate Intersecting(Set a, Set b)
predicate Equal(Set a, Set b)
predicate In(Element x, Set s)
predicate NotIn(Element x, Set s)
`

const GRAPHS_DOMAIN = `-- Graphs and state machines domain
type Node
type StartNode <: Node
type AcceptNode <: Node
type HighlightNode <: Node
type Edge

function DirectedEdge(Node u, Node v) -> Edge
function UndirectedEdge(Node u, Node v) -> Edge
function SelfLoop(Node u) -> Edge

predicate Above(Node u, Node v)
predicate Below(Node u, Node v)
predicate LeftOf(Node u, Node v)
predicate Connected(Node u, Node v)
predicate HighlightEdge(Edge e)
`

/** Kept free of app imports: the server bundles this file too. */
export type PenrosePack = 'geometry' | 'vectors' | 'sets' | 'graphs'

export const PENROSE_DOMAINS: Record<PenrosePack, string> = {
  geometry: GEOMETRY_DOMAIN,
  vectors: VECTORS_DOMAIN,
  sets: SETS_DOMAIN,
  graphs: GRAPHS_DOMAIN
}
