// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import Foundation
@testable import LukasKit
import Testing

struct BrainTests {
    @Test func readsTheDashboardsData() throws {
        let json = #"{"stand":"2026-12-30","zahlen":{},"knoten":[{"id":"lukas","art":"identitaet","titel":"Lukas","gewicht":1,"text":"","daten":{},"datei":"","ordner":""},{"id":"erinnerung/1","art":"erinnerung","titel":"Kaffee","gewicht":7,"text":"Mag Kaffee"},{"id":"erinnerung/1","art":"erinnerung","titel":"Doppelt"}],"kanten":[{"von":"erinnerung/1","nach":"lukas","art":"x","gewicht":0.4},{"von":"lukas","nach":"erinnerung/1","art":"y"},{"von":"lukas","nach":"fehlt"},{"von":"lukas","nach":"lukas"}]}"#
        let brain = try JSONDecoder().decode(Brain.self, from: Data(json.utf8))
        #expect(brain.nodes.map(\.title) == ["Lukas", "Kaffee"])
        #expect(brain.nodes[1].weight == 1)
        #expect(brain.links == [Link("erinnerung/1", "lukas", weight: 0.4)])
    }
    private typealias Link = Brain.Link

    @Test(arguments: [true, false]) func demoHangsTogether(german: Bool) {
        let brain = Brain.demo(german: german), linked = Set(brain.links.flatMap { [$0.from, $0.to] })
        #expect(brain.nodes.count > 80)
        #expect(brain.nodes.allSatisfy { linked.contains($0.id) && !$0.title.isEmpty })
        #expect(Set(brain.nodes.map(\.area)) == Set(Brain.Area.allCases))
        #expect(brain.nodes.count { $0.kind == "ziel" } == 3)
    }

    @Test func layoutIsStableAndStaysInside() {
        let brain = Brain.demo(german: true), space = BrainSpace(brain), again = BrainSpace(brain)
        #expect(space.places == again.places)
        #expect(space.places[0] == .zero)
        for place in space.places.dropFirst() {
            let far = (place * place).sum().squareRoot()
            #expect(far <= BrainSpace.surface(place / far) + 0.02)
        }
        // Nobody covers another one.
        for a in space.places.indices { for b in space.places.indices where b > a {
            let way = space.places[a] - space.places[b]
            #expect((way * way).sum() > 0.0004)
        } }
    }

    /// A camera that looks along -z at the middle.
    private func camera(_ far: Float, at origin: SIMD3<Float> = .zero, overview: Float = 7) -> BrainSight.View {
        let focal: Float = 1 / tanf(0.4), near = 0.02 * min(1, far), deep: Float = 30, width: Float = 1284, height: Float = 2778
        let a = deep / (near - deep)
        return .init(world: ([focal / width * height, 0, 0, 0], [0, focal, 0, 0], [0, 0, a, -1], [0, 0, near * a - a * far, far]), origin: origin, width: width, height: height, unit: height * focal / 2, far: far, overview: overview)
    }

    @Test func onlyWhatIsInThePictureIsDrawn() {
        let space = BrainSpace(.demo(german: false)), drawing = BrainDrawing(space) { _ in .one }
        var sight = BrainSight(space, drawing)
        let shown = [Float](repeating: 1, count: space.nodes.count)
        sight.look(camera(7), shown: shown, target: nil)
        #expect(sight.cells.count == space.nodes.count)
        #expect(Set(sight.links + sight.longLinks).count == space.links.count)
        #expect(Set(sight.arms).count == sight.arms.count && sight.arms.allSatisfy { $0 < drawing.armOwners.count })
        // Close to one cell most of the others are outside, but never the one itself.
        sight.look(camera(0.2, at: space.places[5]), shown: shown, target: 5)
        #expect(sight.cells.contains(5) && sight.cells.count < space.nodes.count / 2)
        #expect(sight.links.count + sight.longLinks.count < space.links.count)
        // What is dark is not drawn.
        sight.look(camera(7), shown: shown.map { _ in 0 }, target: nil)
        #expect(sight.cells.isEmpty && sight.links.isEmpty && sight.longLinks.isEmpty && sight.arms.isEmpty)
    }

    @Test func aFullBrainShinesLessFromCloseBy() {
        func exposure(_ count: Int, _ far: Float = 3) -> Float {
            let nodes = [Brain.Node(id: "hub", kind: "thema", title: "hub")] + (0..<count).map { Brain.Node(id: "\($0)", kind: "erinnerung", title: "") }
            let space = BrainSpace(Brain(nodes: nodes, links: (0..<count).map { .init("\($0)", "hub") }))
            var sight = BrainSight(space, BrainDrawing(space) { _ in .one })
            sight.look(camera(far), shown: [Float](repeating: 1, count: nodes.count), target: nil)
            return sight.exposure
        }
        let few = exposure(20), many = exposure(1200)
        #expect(few == 1 && many < 0.7 && many >= 0.1)
        // With the whole brain in the picture everything shines as much as it can.
        #expect(exposure(1200, 7) == 1 && exposure(1200, 9) == 1 && BrainSight.glow(7, overview: 7) == 1 && BrainSight.focus(7, overview: 7) == 0)
        // The glow never grows on the way in.
        let sizes = stride(from: Float(0.01), through: 6, by: 0.1).map { BrainSight.glow($0, overview: 5.2) }
        #expect(sizes == sizes.sorted() && sizes.first! > 0.3 && sizes.last == 1)
    }

    @Test func emptyAndHugeBrainsWork() {
        #expect(BrainSpace(Brain(nodes: [], links: [])).places.isEmpty)
        let nodes = (0..<1700).map { Brain.Node(id: "\($0)", kind: $0 % 17 == 0 ? "thema" : "erinnerung", title: "\($0)") }
        let space = BrainSpace(Brain(nodes: nodes, links: (0..<1700).map { .init("\($0)", "\($0 / 17 * 17)") }))
        #expect(space.places.count == 1700 && space.places.allSatisfy { $0.x.isFinite && $0.y.isFinite && $0.z.isFinite })
        #expect(space.neighbours(of: 0).count == 16)
    }

    @Test func aThoughtTravelsAndEnds() {
        let space = BrainSpace(Brain(nodes: ["a", "b", "c"].map { .init(id: $0, kind: $0 == "a" ? "thema" : "erinnerung", title: $0) }, links: [.init("b", "a"), .init("a", "c")]))
        var activity = BrainActivity(space)
        activity.fire(0, at: 1, in: space)
        #expect(activity.lit[0] == 1 && activity.lit[1] < 0)
        #expect(activity.forward == [false, true])
        activity.advance(to: 1.5, in: space)
        #expect(activity.lit[1] < 0)
        activity.advance(to: 1.8, in: space)
        #expect(activity.lit[1] == 1 + BrainActivity.travel && activity.lit[2] == activity.lit[1])
        // Nothing grows without end, also in a dense brain.
        let large = BrainSpace(.demo(german: true))
        var busy = BrainActivity(large)
        for step in 0..<6000 { busy.advance(to: Float(step) / 30, in: large) }
        #expect(busy.lit.count { $0 > 0 } > 40)
        #expect(large.arms().count > 400 && large.links.indices.allSatisfy { large.bend(of: $0).0.x.isFinite })
    }

    @Test func factsBecomeABrain() throws {
        let facts = [LukasCloud.Fact(id: 4, text: String(repeating: "lang ", count: 30), createdAt: .now)]
        let brain = Brain(facts: facts)
        #expect(brain.nodes.count == 2 && brain.links.count == 1)
        #expect(brain.nodes[1].title.count < 65 && brain.nodes[1].title.hasSuffix(" …"))
    }

    @Test func aDrawingHasItsRowsInTheOrderOfTheShaders() throws {
        let space = BrainSpace(Brain.demo(german: false)), drawing = BrainDrawing(space) { $0.isSelf ? [1, 0, 0] : [0, 1, 0] }
        #expect(drawing.cells.count == space.nodes.count * BrainDrawing.cellRows && drawing.sizes.count == space.nodes.count)
        #expect(drawing.links.count == space.links.count * BrainDrawing.linkRows)
        #expect(drawing.arms.count == drawing.armOwners.count * BrainDrawing.armRows && drawing.armOwners.count == space.arms().count)
        for (number, node) in space.nodes.enumerated() {
            #expect(drawing.cells[number * 3] == SIMD4(space.places[number], drawing.sizes[number]))
            #expect(drawing.cells[number * 3 + 1] == (node.isSelf ? [1, 0, 0, 0] : [0, 1, 0, 0]))
        }
        // He himself is the largest, a topic is larger than what belongs to it.
        let size = { (wanted: (Brain.Node) -> Bool) in space.nodes.indices.filter { wanted(space.nodes[$0]) }.map { drawing.sizes[$0] } }
        #expect(size { $0.isSelf }.max()! > size { $0.isHub }.max()! && size { $0.isHub }.min()! > size { !$0.isHub && !$0.isSelf }.max()!)
        for (number, link) in space.links.enumerated() {
            let rows = Array(drawing.links[number * 7..<number * 7 + 7])
            #expect(rows[0] == SIMD4(space.places[link.from], 0.25 + 0.75 * link.weight) && rows[6].x == drawing.sizes[link.from] && rows[6].y == drawing.sizes[link.to])
            #expect(rows[6].z == min(1, (10 / Float(space.linksOf[link.from].count)).squareRoot()) && rows[6].w > 0 && rows[6].w <= 1)
        }
        // An arm begins inside the skin of its cell and still has a way to go.
        for (number, owner) in drawing.armOwners.enumerated() {
            let way = drawing.arms[number * 4 + 1], long = (way.x * way.x + way.y * way.y + way.z * way.z).squareRoot()
            #expect(way.w > 0 && way.w <= 0.6 && way.w * long <= drawing.sizes[owner] && drawing.arms[number * 4 + 2].w == drawing.sizes[owner])
        }
    }

    @Test func comingCloserNeverEnds() {
        var depth = BrainDepth(), far: Float = 1, deepest = 0
        for _ in 0..<400 {
            far = depth.settle(far * 0.8)
            #expect(far >= BrainDepth.nearest && (depth.steps == 0 || far < BrainDepth.nearest * 2))
            deepest = max(deepest, depth.steps)
        }
        #expect(deepest > 100)
        // And the way back is as long.
        for _ in 0..<400 { far = depth.settle(far / 0.8) }
        #expect(depth.steps == 0 && far > 0.9 && far < 1.1)
        var still = BrainDepth()
        #expect(still.settle(0.5) == 0.5 && still.steps == 0)
        #expect(still.settle(0) >= BrainDepth.nearest && still.steps <= 11)
    }

    /// For a picture without a phone: LUKAS_BRAIN_FILE=… swift test --filter exportForPreview
    @Test(.enabled(if: ProcessInfo.processInfo.environment["LUKAS_BRAIN_FILE"] != nil)) func exportForPreview() throws {
        var nodes = [Brain.Node(id: "lukas", kind: "identitaet", title: "Lukas", weight: 1)], links: [Brain.Link] = [], chance = Chance("preview")
        let kinds = ["erinnerung", "aussage", "episode", "ziel", "agent", "gefuehl"]
        for topic in 0..<44 { nodes.append(Brain.Node(id: "t\(topic)", kind: "thema", title: "", weight: 0.5)); links.append(Brain.Link("lukas", "t\(topic)")) }
        for number in 0..<1220 {
            let kind = Int(chance.next() * chance.next() * 8), weight = Double(chance.next()), count = chance.next() < 0.66 ? 2 : 1
            nodes.append(Brain.Node(id: "n\(number)", kind: kinds[min(5, kind)], title: "", weight: weight))
            for _ in 0..<count {
                let far = chance.next() < 0.15, topic = Int(chance.next() * 43.9), strength = Double(chance.next())
                links.append(Brain.Link("n\(number)", far ? "lukas" : "t\(topic)", weight: strength))
            }
        }
        let palette: [UInt32] = [0x78BAFF, 0x9F99FF, 0x65D8CE, 0xF0C878, 0xA6E08C, 0xE59AD8]
        let colors = palette.map { (hex: UInt32) -> SIMD3<Float> in
            let red = Float(hex >> 16 & 0xFF), green = Float(hex >> 8 & 0xFF), blue = Float(hex & 0xFF)
            return SIMD3<Float>(red, green, blue) / 255
        }
        let drawing = BrainDrawing(BrainSpace(Brain(nodes: nodes, links: links))) { $0.isSelf ? [1, 0.91, 0.76] : colors[$0.area.rawValue] }
        var file = Data()
        for rows in [drawing.cells, drawing.links, drawing.arms, BrainSpace.shell(36_000).map { SIMD4($0.place, $0.light) }] {
            withUnsafeBytes(of: Int32(rows.count)) { file.append(contentsOf: $0) }
            rows.withUnsafeBytes { file.append(contentsOf: $0) }
        }
        try file.write(to: URL(fileURLWithPath: ProcessInfo.processInfo.environment["LUKAS_BRAIN_FILE"]!))
    }
}
