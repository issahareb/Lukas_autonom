// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import Foundation

/// The rows of numbers the graphics chip draws a brain from. `BrainShaders.swift` reads them in the same order.
public struct BrainDrawing: Sendable {
    public static let cellRows = 3, linkRows = 7, armRows = 4
    public private(set) var cells: [SIMD4<Float>] = [], links: [SIMD4<Float>] = [], arms: [SIMD4<Float>] = []
    /// Half the width of every cell.
    public let sizes: [Float]
    public private(set) var armOwners: [Int] = []

    public init(_ space: BrainSpace, color: (Brain.Node) -> SIMD3<Float>) {
        let sizes = space.nodes.enumerated().map { number, node -> Float in
            if node.isSelf { return 0.05 }
            return node.isHub ? 0.02 + 0.0045 * min(5, log2(Float(space.linksOf[number].count + 1))) : 0.011 + 0.009 * Float(node.weight)
        }
        self.sizes = sizes
        // From close by, hundreds of links in one cell would add up to one white spot. Each of them is quieter there.
        let crowd = space.linksOf.map { min(1, (10 / Float(max($0.count, 1))).squareRoot()) }
        var chance = Chance("phases")
        for (number, node) in space.nodes.enumerated() {
            cells += [SIMD4(space.places[number], sizes[number]), SIMD4(color(node), 0), SIMD4(-99, chance.next(), 0, 0)]
        }
        for (number, link) in space.links.enumerated() {
            let bend = space.bend(of: number)
            links += [SIMD4(space.places[link.from], 0.25 + 0.75 * link.weight), SIMD4(space.places[link.to], chance.next()), SIMD4(bend.0, -99), SIMD4(bend.1, 1),
                      SIMD4(color(space.nodes[link.from]), 0), SIMD4(color(space.nodes[link.to]), 0), SIMD4(sizes[link.from], sizes[link.to], crowd[link.from], crowd[link.to])]
        }
        for arm in space.arms() {
            let long = (arm.way * arm.way).sum().squareRoot()
            arms += [SIMD4(space.places[arm.node], arm.phase), SIMD4(arm.way, min(0.6, sizes[arm.node] * 0.9 / max(long, 0.001))), SIMD4(arm.bend, sizes[arm.node]), SIMD4(color(space.nodes[arm.node]), 0)]
            armOwners.append(arm.node)
        }
    }
}

/// Coming closer without an end. Inside a cell every pattern contains the same one at half the size, so a camera that
/// is closer than numbers can say steps back by half and counts the step instead: the picture stays the same.
public struct BrainDepth: Equatable, Sendable {
    public static let nearest: Float = 0.0001
    public private(set) var steps = 0
    public init() {}

    /// The distance to draw with, for a wish that may be closer than `nearest`.
    public mutating func settle(_ far: Float) -> Float {
        var far = max(far, Self.nearest / 1024)
        while far < Self.nearest { far *= 2; steps += 1 }
        while steps > 0 && far >= Self.nearest * 2 { far /= 2; steps -= 1 }
        return far
    }
}
