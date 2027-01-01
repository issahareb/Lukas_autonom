// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import Foundation
import Testing
@testable import LukasKit

@Suite("The colour Lukas wears")
struct AccentTests {
    @Test("does the same sums as the dashboard") func sameSums() throws {
        let root = URL(filePath: #filePath).deletingLastPathComponent().appending(path: "../../../../..").standardized
        let cases = try JSONDecoder().decode([String: [String: String]].self, from: Data(contentsOf: root.appending(path: "artifacts/lukas-ui/src/lib/accent-cases.json")))
        #expect(cases.count > 15)
        for (chosen, wanted) in cases {
            let accent = Accent(try #require(Accent.hex(chosen)))
            let own = Dictionary(uniqueKeysWithValues: Mirror(reflecting: accent).children.map { ($0.label!, Accent.text($0.value as! UInt32)) })
            #expect(own == wanted, "\(chosen)")
        }
    }

    @Test("Lime restores the primary icon and each preset has a distinct Home Screen icon")
    func appIcons() {
        let icons = Accent.Icon.allCases
        #expect(icons.count == 8)
        #expect(Set(icons.compactMap(\.alternateName)).count == 7)
        #expect(Accent.Icon.matching(0xC8F04A).alternateName == nil)
        #expect(Accent.Icon.matching(0xA9C4FF).alternateName == "AppIconIce")
        for icon in icons {
            #expect(Accent.Icon.matching(icon.hex) == icon)
            #expect(Accent.Icon.matching(icon.hex ^ 1) == icon)
        }
        #expect(Accent.Icon.matching(0x444444) == .white)
    }

    @Test("reads only colours") func reading() {
        #expect(Accent.hex("#a9c4ff") == 0xA9C4FF)
        #expect(Accent.hex("#FF9E8A") == 0xFF9E8A)
        for wrong in [nil, "", "red", "a9c4ff", "#fff", "#a9c4ff80", "#zzzzzz", "#+12345"] { #expect(Accent.hex(wrong) == nil) }
        #expect(Accent.text(0x00000A) == "#00000a")
    }

    @Test("stays readable, whatever is chosen") func readable() {
        for hex in stride(from: UInt32(0), through: 0xFFFFFF, by: 40_961) {
            let accent = Accent(hex)
            #expect(Accent.contrast(accent.glow, 0x0A0B09) > 7)
            #expect(Accent.contrast(accent.text, accent.soft) > 4.5)
            #expect(Accent.contrast(accent.darkText, accent.darkSoft) > 4.5)
        }
    }

    @Test("recolours his light and nothing else in a picture") func picture() {
        // Light, half of it on black glass, shell, black glass, antenna, nothing.
        var pixels: [UInt8] = [169, 196, 255, 255, 85, 98, 128, 255, 251, 248, 240, 255, 10, 11, 9, 255, 255, 106, 61, 255, 0, 0, 0, 0]
        let before = pixels
        pixels.withUnsafeMutableBufferPointer { Accent.ice.recolour($0) }
        #expect(pixels == before)
        let coral = Accent(0xFF9E8A)
        pixels.withUnsafeMutableBufferPointer { coral.recolour($0) }
        #expect(Array(pixels[0..<4]) == [255, 158, 138, 255])
        #expect(Array(pixels[4..<8]) == [128, 79, 70, 255])
        #expect(Array(pixels[8...]) == Array(before[8...]))
    }
}
