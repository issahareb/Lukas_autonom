// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import Foundation

/// What Lukas knows and how it hangs together: the same data as the page "Brain" of the dashboard.
public struct Brain: Decodable, Equatable, Sendable {
    /// Content areas of the dashboard. They say nothing about real areas of a brain.
    public enum Area: Int, CaseIterable, Sendable { case memories, knowledge, experiences, goals, people, feelings }

    public struct Node: Decodable, Equatable, Identifiable, Sendable {
        public var id: String
        /// The kind, for example "erinnerung" or "ziel".
        public var kind: String
        public var title: String
        public var text: String
        /// 0...1, how much it matters.
        public var weight: Double

        public init(id: String, kind: String, title: String, text: String = "", weight: Double = 0.4) {
            self.id = id; self.kind = kind; self.title = title; self.text = text; self.weight = weight
        }
        private enum Key: String, CodingKey { case id, art, titel, text, gewicht }
        public init(from decoder: any Decoder) throws {
            let box = try decoder.container(keyedBy: Key.self)
            id = try box.decode(String.self, forKey: .id)
            kind = try box.decodeIfPresent(String.self, forKey: .art) ?? "erinnerung"
            title = try box.decodeIfPresent(String.self, forKey: .titel) ?? id
            text = try box.decodeIfPresent(String.self, forKey: .text) ?? ""
            weight = min(1, max(0, try box.decodeIfPresent(Double.self, forKey: .gewicht) ?? 0.2))
        }

        public var isSelf: Bool { kind == "identitaet" }
        /// Topics and categories hold the others together.
        public var isHub: Bool { ["thema", "kategorie", "subjekt", "episodenart"].contains(kind) }
        public var area: Area {
            switch kind {
            case "subjekt", "aussage": .knowledge
            case "episode", "episodenart", "tagebuch", "meldung": .experiences
            case "ziel", "strategie": .goals
            case "agent", "mitarbeiter": .people
            case "gefuehl": .feelings
            default: .memories
            }
        }
    }

    public struct Link: Decodable, Equatable, Sendable {
        public var from: String, to: String
        public var weight: Double
        public init(_ from: String, _ to: String, weight: Double = 0.5) { self.from = from; self.to = to; self.weight = weight }
        private enum Key: String, CodingKey { case von, nach, gewicht }
        public init(from decoder: any Decoder) throws {
            let box = try decoder.container(keyedBy: Key.self)
            from = try box.decode(String.self, forKey: .von)
            to = try box.decode(String.self, forKey: .nach)
            weight = min(1, max(0, try box.decodeIfPresent(Double.self, forKey: .gewicht) ?? 0.5))
        }
    }

    public private(set) var nodes: [Node]
    public private(set) var links: [Link]

    /// Every node once, and only links whose two ends exist.
    public init(nodes: [Node], links: [Link]) {
        var known: Set<String> = [], pairs: Set<Set<String>> = []
        self.nodes = nodes.filter { known.insert($0.id).inserted }
        self.links = links.filter { known.contains($0.from) && known.contains($0.to) && $0.from != $0.to && pairs.insert([$0.from, $0.to]).inserted }
    }
    private enum Key: String, CodingKey { case knoten, kanten }
    public init(from decoder: any Decoder) throws {
        let box = try decoder.container(keyedBy: Key.self)
        self.init(nodes: try box.decode([Node].self, forKey: .knoten), links: try box.decode([Link].self, forKey: .kanten))
    }

    /// The hosted Lukas keeps single facts. They all belong to him, more is not known.
    public init(facts: [LukasCloud.Fact]) {
        self.init(nodes: [Node(id: "lukas", kind: "identitaet", title: "Lukas", weight: 1)] + facts.map { Node(id: "fact/\($0.id)", kind: "erinnerung", title: Self.short($0.text), text: $0.text) },
                  links: facts.map { Link("lukas", "fact/\($0.id)", weight: 0.4) })
    }

    /// The same brain with other headings: the server names its categories with short English words.
    public func naming(_ kind: String, _ name: (String) -> String) -> Brain {
        Brain(nodes: nodes.map { node in
            guard node.kind == kind else { return node }
            var named = node
            named.title = name(node.title)
            return named
        }, links: links)
    }

    static func short(_ text: String) -> String {
        guard text.count > 60 else { return text }
        let cut = text.prefix(60)
        return String(cut[..<(cut.lastIndex(of: " ") ?? cut.endIndex)]) + " …"
    }
}

/// A brain laid out in space, ready to be drawn. One unit is half the length of the brain;
/// x goes to the right, y up and z to the front, where the face is.
public struct BrainSpace: Sendable {
    public typealias Point = SIMD3<Float>

    public let nodes: [Brain.Node]
    public let places: [Point]
    public let links: [(from: Int, to: Int, weight: Float)]
    /// For every node: the numbers of its links.
    public let linksOf: [[Int]]
    // Prepared on the layout worker. The sheet can move without scanning the graph.
    public let thoughtCount: Int
    public private(set) var areaCounts: [Brain.Area: Int] = [:]
    public private(set) var listGroups: [BrainGroup] = []

    /// The same brain always looks the same. Takes a moment for a large one, so not on the main thread.
    public init(_ brain: Brain) {
        let nodes = brain.nodes, count = brain.nodes.count
        self.nodes = nodes
        let index = Dictionary(uniqueKeysWithValues: nodes.enumerated().map { ($1.id, $0) })
        let links = brain.links.map { (from: index[$0.from]!, to: index[$0.to]!, weight: Float($0.weight)) }
        self.links = links
        var linksOf = [[Int]](repeating: [], count: count)
        for (number, link) in links.enumerated() { linksOf[link.from].append(number); linksOf[link.to].append(number) }
        self.linksOf = linksOf

        var chances = nodes.map { Chance($0.id) }
        var places = nodes.indices.map { i -> Point in
            if nodes[i].isSelf { return .zero }
            let lobe = Self.lobe(nodes[i].area)
            let side: Float = chances[i].next() < 0.5 ? -1 : 1
            let way = chances[i].direction(), far = cbrtf(0.08 + 0.92 * chances[i].next())
            return Self.inside(lobe.center * Point(side, 1, 1) + way * lobe.size * far)
        }
        // What belongs to a topic lies around it.
        for i in nodes.indices where !nodes[i].isSelf && !nodes[i].isHub {
            let hubs = linksOf[i].map { links[$0].from == i ? links[$0].to : links[$0].from }.filter { nodes[$0].isHub }
            guard !hubs.isEmpty else { continue }
            // One topic, not the middle between several: that would be a place without meaning.
            let home = places[hubs[Int(chances[i].next() * 0.999 * Float(hubs.count))]]
            places[i] = Self.inside(home + chances[i].direction() * (0.07 + 0.2 * chances[i].next()))
        }
        // Nobody sits on another one's place.
        let room = min(0.17, 0.95 / cbrtf(Float(max(count, 1))))
        for _ in 0..<(count > 900 ? 10 : 22) {
            var push = [Point](repeating: .zero, count: count)
            for a in 0..<count {
                let here = places[a]
                for b in (a + 1)..<max(count, a + 1) {
                    let way = here - places[b], far = (way * way).sum()
                    guard far < room * room else { continue }
                    let distance = max(far.squareRoot(), 0.001)
                    let step = way / distance * (room - distance) * 0.3
                    push[a] += step
                    push[b] -= step
                }
            }
            for i in 0..<count where !nodes[i].isSelf { places[i] = Self.inside(places[i] + push[i]) }
        }
        self.places = places
        thoughtCount = nodes.count { !$0.isSelf }
        listGroups = makeGroups()
        for group in listGroups { areaCounts[group.area, default: 0] += group.members.count }
    }

    /// All nodes that hang directly on this one, the strongest link first.
    public func neighbours(of node: Int) -> [Int] {
        linksOf[node].sorted { links[$0].weight > links[$1].weight }.map { links[$0].from == node ? links[$0].to : links[$0].from }
    }

    /// The way of a link: long ones bend towards the middle like nerve tracts, short ones a little to the side.
    public func bend(of link: Int) -> (Point, Point) {
        var chance = Chance(nodes[links[link].from].id + nodes[links[link].to].id)
        let start = places[links[link].from], end = places[links[link].to], way = end - start
        let far = max((way * way).sum().squareRoot(), 0.001)
        let pull = (start + end) * -0.275 * min(1, far)
        let side = Self.across(way, Point(0.3, 1, 0.2 + chance.next())) * far * (0.08 + 0.16 * chance.next()) * (chance.next() < 0.5 ? -1 : 1)
        return (start + way * 0.3 + pull + side, start + way * 0.7 + pull + side * 0.6)
    }

    /// The fine arms of the nerve cells. They belong to the drawing and end nowhere: no made-up connection.
    public func arms() -> [(node: Int, way: Point, bend: Point, phase: Float)] {
        nodes.indices.flatMap { node in
            var chance = Chance(nodes[node].id + "/arms")
            let length: Float = nodes[node].isSelf ? 0.2 : nodes[node].isHub ? 0.12 : 0.06
            return (0..<(nodes[node].isSelf ? 16 : nodes[node].isHub ? 9 : 5)).map { _ in
                let way = chance.direction(), long = length * (0.5 + chance.next())
                return (node, way * long, Self.across(way, Point(0.3, 0.9, 0.1)) * long * 0.3, chance.next())
            }
        }
    }

    private static func across(_ a: Point, _ b: Point) -> Point {
        let c = Point(a.y * b.z - a.z * b.y, a.z * b.x - a.x * b.z, a.x * b.y - a.y * b.x), long = (c * c).sum().squareRoot()
        return long > 0.0001 ? c / long : Point(1, 0, 0)
    }

    private static func lobe(_ area: Brain.Area) -> (center: Point, size: Point) {
        switch area {
        case .memories: (Point(0.4, 0.14, 0.02), Point(0.2, 0.32, 0.42))
        case .knowledge: (Point(0.34, 0.2, -0.52), Point(0.2, 0.26, 0.24))
        case .experiences: (Point(0.42, -0.22, 0.14), Point(0.14, 0.13, 0.34))
        case .goals: (Point(0.28, 0.2, 0.62), Point(0.18, 0.24, 0.16))
        case .people: (Point(0.26, -0.24, -0.46), Point(0.17, 0.12, 0.18))
        case .feelings: (Point(0.15, -0.04, 0.08), Point(0.06, 0.12, 0.2))
        }
    }

    // MARK: Shape

    /// How far the surface is in this direction, without the folds.
    static func surface(_ way: Point) -> Float {
        // An egg: wide behind, flat below.
        let width: Float = 0.72 - 0.08 * way.z, height: Float = way.y > 0 ? 0.76 : 0.5
        let ball = Point(way.x / width, way.y / height, way.z / 0.96)
        var far = 1 / (ball * ball).sum().squareRoot()
        // The groove between the two halves, deepest on top.
        far *= 1 - 0.24 * expf(-(way.x * way.x) / 0.004) * max(0, 0.35 + way.y)
        // The temporal lobes stand out on both sides.
        far *= 1 + 0.13 * expf(-powf(way.y + 0.36, 2) / 0.03) * expf(-powf(way.z - 0.25, 2) / 0.2) * min(1, abs(way.x) * 1.6)
        return max(far, cerebellum(way) ?? 0)
    }

    /// The small brain below at the back, a ball of its own.
    private static func cerebellum(_ way: Point) -> Float? {
        let center = Point(way.x < 0 ? -0.17 : 0.17, -0.46, -0.52), radius: Float = 0.27
        let middle = (way * center).sum(), rest = middle * middle - (center * center).sum() + radius * radius
        return middle > 0 && rest > 0 ? middle + rest.squareRoot() : nil
    }

    /// Bent sines that wander like the folds of a brain. Zero in a furrow, one on a ridge.
    static func fold(_ way: Point) -> Float {
        if let small = cerebellum(way), small >= surface(way) { return abs(sinf(way.y * small * 48)) }
        let x = abs(way.x) * 1.15, y = way.y, z = way.z
        let bend = sinf(5.1 * y + 1.7) + 0.9 * sinf(6.3 * z + 3.1 * x) + 0.7 * cosf(6.2 * x - 4.4 * y)
        let other = cosf(5.6 * z - 2.2) + 1.1 * sinf(6.6 * x + 2.9 * y)
        return min(1, abs(sinf(7.2 * z + 1.9 * bend + 2.1 * y) * 0.66 + sinf(8.1 * y + 1.7 * other + 1.3 * bend) * 0.5))
    }

    private static func inside(_ point: Point) -> Point {
        let far = (point * point).sum().squareRoot()
        guard far > 0.001 else { return point }
        let way = point / far
        // The groove stays free too.
        var place = far > surface(way) * 0.86 ? way * surface(way) * 0.86 : point
        if abs(place.x) < 0.045 { place.x = place.x < 0 ? -0.045 : 0.045 }
        return place
    }

    /// Fine points on the folded surface: the outline of the brain around everything he knows.
    public static func shell(_ count: Int) -> [(place: Point, light: Float)] {
        var chance = Chance("shell"), points: [(place: Point, light: Float)] = []
        points.reserveCapacity(count)
        while points.count < count {
            let way = chance.direction(), fold = fold(way)
            // Light lies on the ridges, the furrows stay dark.
            let ridge = fold.squareRoot() * min(1, fold * 3)
            guard chance.next() < 0.06 + 0.94 * ridge else { continue }
            points.append((way * surface(way) * (0.93 + 0.075 * ridge + 0.008 * chance.next()), 0.15 + 0.85 * ridge * (0.55 + 0.45 * chance.next())))
        }
        return points
    }
}

/// Thoughts that run through the brain: a topic lights up, the signal travels along its links and some of the
/// cells it reaches pass it on.
public struct BrainActivity: Sendable {
    /// When every cell last lit up, and when a signal last started on every link.
    public private(set) var lit: [Float]
    public private(set) var started: [Float]
    public private(set) var forward: [Bool]
    /// How long a signal is on its way.
    public static let travel: Float = 0.72
    private static let never: Float = -99

    private var arrivals: [(time: Float, node: Int, hop: Int)] = []
    private var next: Float = 0.6
    private var chance = Chance("activity")
    private let sources: [Int]

    public init(_ space: BrainSpace) {
        lit = Array(repeating: Self.never, count: space.nodes.count)
        started = Array(repeating: Self.never, count: space.links.count)
        forward = Array(repeating: true, count: space.links.count)
        sources = space.nodes.indices.filter { (space.nodes[$0].isHub || space.nodes[$0].isSelf) && !space.linksOf[$0].isEmpty }
    }

    public mutating func advance(to time: Float, in space: BrainSpace) {
        let due = arrivals.filter { $0.time <= time }
        arrivals.removeAll { $0.time <= time }
        for arrival in due where arrival.time - lit[arrival.node] > 1 { fire(arrival.node, at: arrival.time, hop: arrival.hop, in: space) }
        guard time >= next, !sources.isEmpty else { return }
        fire(sources[min(sources.count - 1, Int(chance.next() * Float(sources.count)))], at: time, in: space)
        next = time + 1.2 + chance.next() * 1.6
    }

    /// A tap starts a thought too.
    public mutating func fire(_ node: Int, at time: Float, hop: Int = 0, in space: BrainSpace) {
        lit[node] = time
        guard hop < 3 else { return }
        for link in space.linksOf[node] where (hop == 0 || chance.next() < 0.45) && time - started[link] > 1.8 {
            started[link] = time + 0.05 * chance.next()
            forward[link] = space.links[link].from == node
            arrivals.append((time + Self.travel, forward[link] ? space.links[link].to : space.links[link].from, hop + 1))
        }
    }
}

/// The same row of numbers for the same name, on every phone.
public struct Chance: Sendable {
    private var state: UInt64
    public init(_ name: String) { state = name.utf8.reduce(14_695_981_039_346_656_037) { ($0 ^ UInt64($1)) &* 1_099_511_628_211 } }
    public mutating func next() -> Float {
        state &+= 0x9E37_79B9_7F4A_7C15
        var z = state
        z = (z ^ (z >> 30)) &* 0xBF58_476D_1CE4_E5B9
        z = (z ^ (z >> 27)) &* 0x94D0_49BB_1331_11EB
        return Float((z ^ (z >> 31)) >> 40) / Float(1 << 24)
    }
    public mutating func direction() -> SIMD3<Float> {
        let up = 2 * next() - 1, turn = 2 * Float.pi * next(), flat = max(0, 1 - up * up).squareRoot()
        return SIMD3(flat * cosf(turn), up, flat * sinf(turn))
    }
}
