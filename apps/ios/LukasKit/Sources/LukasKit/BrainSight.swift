// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import Foundation

/// What of a brain is in the picture right now, and how bright it may shine there. A brain with a thousand cells
/// would otherwise add up to one white spot, and the phone would draw thousands of lines nobody sees.
public struct BrainSight: Sendable {
    /// The camera for one picture.
    public struct View: Sendable {
        /// The four columns that bring a place, seen from `origin`, into the picture.
        public var world: (SIMD4<Float>, SIMD4<Float>, SIMD4<Float>, SIMD4<Float>)
        public var origin: SIMD3<Float>
        /// Width and height of the picture, and how large one unit is at the distance one. In pixels.
        public var width: Float, height: Float, unit: Float
        /// How far the camera is from what it looks at, and how far it is when the whole brain is in the picture.
        public var far: Float, overview: Float
        public init(world: (SIMD4<Float>, SIMD4<Float>, SIMD4<Float>, SIMD4<Float>), origin: SIMD3<Float>, width: Float, height: Float, unit: Float, far: Float, overview: Float) {
            (self.world, self.origin, self.width, self.height, self.unit, self.far, self.overview) = (world, origin, width, height, unit, far, overview)
        }
    }

    /// The numbers of what is to be drawn. Links that are long in the picture need more pieces to stay round.
    public private(set) var cells: [UInt32] = [], links: [UInt32] = [], longLinks: [UInt32] = [], arms: [UInt32] = []
    /// How bright the light of the fullest place in the picture may stay. 1: as it is.
    public private(set) var exposure: Float = 1

    private let places: [SIMD3<Float>], sizes: [Float], ways: [(from: Int, to: Int, a: SIMD3<Float>, b: SIMD3<Float>)]
    private let armsOf: [Range<UInt32>], armLength: [Float]
    private static let columns = 6, rows = 10

    public init(_ space: BrainSpace, _ drawing: BrainDrawing) {
        places = space.places
        sizes = drawing.sizes
        func point(_ row: SIMD4<Float>) -> SIMD3<Float> { SIMD3(row.x, row.y, row.z) }
        ways = space.links.enumerated().map { number, link in
            (link.from, link.to, point(drawing.links[number * BrainDrawing.linkRows + 2]), point(drawing.links[number * BrainDrawing.linkRows + 3]))
        }
        // The arms of one cell lie one after another.
        var ranges = [Range<UInt32>](repeating: 0..<0, count: space.nodes.count), long = [Float](repeating: 0, count: space.nodes.count)
        for (number, owner) in drawing.armOwners.enumerated() {
            let way = point(drawing.arms[number * BrainDrawing.armRows + 1]), number = UInt32(number)
            ranges[owner] = (ranges[owner].isEmpty ? number : ranges[owner].lowerBound)..<(number + 1)
            long[owner] = max(long[owner], (way * way).sum().squareRoot())
        }
        (armsOf, armLength) = (ranges, long)
    }

    /// 0: the whole brain is in the picture and shines as much as it can. 1: close to it. In between the light is
    /// taken back like in a camera that comes closer and focuses.
    public static func focus(_ far: Float, overview: Float) -> Float {
        let way = min(1, max(0, (0.98 - far / max(overview, 0.01)) / 0.5))
        return way * way * (3 - 2 * way)
    }
    /// How much smaller the glow of a cell gets while one comes closer. It grows more slowly than the distances,
    /// so what was one light far away becomes many separate ones.
    public static func glow(_ far: Float, overview: Float) -> Float {
        let near = min(1, max(0, (far - 0.6) / 2.2))
        return 1 - focus(far, overview: overview) * 0.64 * (1 - near * near * (3 - 2 * near))
    }

    /// `shown`: how bright every cell is. `target`: the cell the camera flies into, always drawn.
    public mutating func look(_ view: View, shown: [Float], target: Int?) {
        cells.removeAll(keepingCapacity: true)
        links.removeAll(keepingCapacity: true)
        longLinks.removeAll(keepingCapacity: true)
        arms.removeAll(keepingCapacity: true)
        let glow = Self.glow(view.far, overview: view.overview), wide = 2 * view.unit / view.width, high = 2 * view.unit / view.height
        // One corner further than the picture is where a thing with this much around it can still reach into it.
        func isAway(_ p: SIMD4<Float>, _ room: Float) -> Bool { p.w <= 0 || abs(p.x) > p.w + room * wide || abs(p.y) > p.w + room * high }
        func project(_ place: SIMD3<Float>) -> SIMD4<Float> {
            let q = place - view.origin
            return view.world.0 * q.x + view.world.1 * q.y + view.world.2 * q.z + view.world.3
        }

        var spots = [SIMD4<Float>](repeating: .zero, count: places.count), light = [Float](repeating: 0, count: Self.columns * Self.rows)
        let tile = view.width * view.height / Float(light.count)
        /// Adds a light to the part of the picture it lies in. `area`: in pixels.
        func add(_ p: SIMD4<Float>, _ area: Float, _ strength: Float) {
            guard p.w > 0.02, abs(p.x) < p.w, abs(p.y) < p.w else { return }
            let column = min(Self.columns - 1, Int((p.x / p.w + 1) / 2 * Float(Self.columns))), row = min(Self.rows - 1, Int((p.y / p.w + 1) / 2 * Float(Self.rows)))
            light[row * Self.columns + column] += min(1, area / tile) * strength
        }

        for node in places.indices {
            let p = project(places[node])
            spots[node] = p
            guard shown[node] > 0.01 || node == target else { continue }
            if node == target || !isAway(p, sizes[node] * 3.8) {
                cells.append(UInt32(node))
                let radius = max(5, sizes[node] * 3.4 * glow * view.unit / max(p.w, 0.01)) * 0.36
                // What is very close opens up into a drawing of its own and no longer glows.
                add(p, .pi * radius * radius, shown[node] * min(1, max(0, (p.w - 0.1) / 0.4)))
            }
            // Arms of a few pixels are not to be seen.
            if armLength[node] * view.unit > 9 * max(p.w, 0.01), !isAway(p, armLength[node] * 1.4) { arms.append(contentsOf: armsOf[node]) }
        }
        for (number, way) in ways.enumerated() {
            guard min(shown[way.from], shown[way.to]) > 0.01 else { continue }
            let four = [spots[way.from], project(way.a), project(way.b), spots[way.to]]
            // A curve stays between its four points. All of them beyond the same edge: nothing to see.
            if four.allSatisfy({ $0.w <= 0 }) || four.allSatisfy({ $0.x > $0.w }) || four.allSatisfy({ $0.x < -$0.w }) || four.allSatisfy({ $0.y > $0.w }) || four.allSatisfy({ $0.y < -$0.w }) { continue }
            var pixels: Float = 0
            for (a, b) in zip(four, four.dropFirst()) {
                guard a.w > 0.05, b.w > 0.05 else { pixels = .infinity; break }
                pixels += hypotf((a.x / a.w - b.x / b.w) * view.width, (a.y / a.w - b.y / b.w) * view.height) / 2
            }
            if pixels > view.height * 0.22 { longLinks.append(UInt32(number)) } else { links.append(UInt32(number)) }
            if pixels.isFinite { for p in four { add(p, pixels / 4 * 7 * glow, 0.2) } }
        }
        // Not the single brightest part, so one large cell does not darken everything.
        let full = light.sorted(by: >)[2]
        let calm = min(1, max(0.1, powf(Self.calm / max(full, 0.001), 0.85)))
        exposure = 1 + (calm - 1) * Self.focus(view.far, overview: view.overview)
    }
    /// So much light may lie over each other before it gets darker.
    static let calm: Float = 1.9
}
