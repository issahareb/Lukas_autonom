// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import Foundation
@testable import LukasKit
import Testing

struct HeadTests {
    /// Middle and half size of the parts in the model.
    private static let parts: [(String, SIMD2<Double>, SIMD2<Double>)] = [
        ("left eye", SIMD2(-11, 2.5), SIMD2(4.5, 6)), ("right eye", SIMD2(11, 2.5), SIMD2(4.5, 6)), ("joyful eye", SIMD2(-11, 2), SIMD2(8, 4.5)), ("lid", SIMD2(11, 0.5), SIMD2(6.5, 2.7)), ("laughing mouth", SIMD2(0, -8.5), SIMD2(9, 4)),
    ]

    @Test func lookingStraightMovesNothing() {
        for (name, middle, half) in Self.parts {
            let slide = FaceSlide(middle: middle, half: half, gaze: .zero)
            #expect(slide.way == .zero && slide.turn == SIMD4(0, 0, 0, 1), "\(name)")
            #expect((slide.position * slide.position).sum() < 1e-12, "\(name)")
        }
    }

    /// The front of an eye stands about 1.7 above the glass. Nothing of it may get behind the glass, wherever he looks.
    @Test func eyesAndMouthStayOnTheGlass() {
        for (name, middle, half) in Self.parts {
            for step in 0..<32 {
                let angle = Double(step) * .pi / 16, gaze = SIMD2(5 * cos(angle), 3.5 * sin(angle)), slide = FaceSlide(middle: middle, half: half, gaze: gaze)
                for x in stride(from: -1.0, through: 1, by: 0.25) { for y in stride(from: -1.0, through: 1, by: 0.25) where x * x + y * y <= 1 {
                    let place = middle + half * SIMD2(x, y), point = slide.moved(SIMD3(place.x, place.y, FaceSlide.front(place) + 1.15)), below = SIMD2(point.x, point.y)
                    #expect(point.z - FaceSlide.front(below) > 1.1 - 0.12, "\(name) sinks in at \(gaze)")
                    #expect(FaceSlide.room(below) > min(1.2, FaceSlide.room(place) - 0.4), "\(name) leaves the glass at \(gaze)")
                } }
            }
        }
    }

    /// A closed eye is a drawn line, never a pressed one.
    @Test func closedEyesHaveTheirOwnShape() {
        #expect(FaceExpression.wink.forms == (.eye, .joy))
        #expect(FaceExpression.sleepy.forms == (.lid, .lid))
        #expect(FaceExpression.delighted.forms == (.joy, .joy))
        #expect(FaceExpression.allCases.filter { $0.forms == (.eye, .eye) }.count == FaceExpression.allCases.count - 3)
    }

    @Test func eyesReallyGoThere() {
        let slide = FaceSlide(middle: SIMD2(-11, 2.5), half: SIMD2(4.5, 6), gaze: SIMD2(5, 3))
        #expect(slide.way == SIMD2(5, 3))
        let middle = slide.moved(SIMD3(-11, 2.5, FaceSlide.front(SIMD2(-11, 2.5))))
        #expect(abs(middle.x + 6) < 0.001 && abs(middle.y - 5.5) < 0.001)
        // At the rim there is no way on, but one back.
        let brow = SIMD2(0.0, 11), size = SIMD2(17.0, 2)
        #expect(FaceSlide(middle: brow, half: size, gaze: SIMD2(0, 20)).way.y < 20)
        #expect(FaceSlide(middle: brow, half: size, gaze: SIMD2(0, -3)).way.y == -3)
    }

    @Test(arguments: HeadMove.all + [.dizzy] + [.sad, .frustrated, .sleepy].flatMap(HeadMove.fitting)) func everyMoveBeginsAndEndsAtRest(_ move: HeadMove) {
        let rest = HeadMove.Pose()
        #expect(move.pose(after: 0) == rest && move.pose(after: move.seconds) == rest && move.pose(after: 99) == rest)
        // One whole turn looks like none.
        let end = move.pose(after: move.seconds - 0.0001)
        #expect(abs(end.turn.remainder(dividingBy: 2 * .pi)) < 0.001 && abs(end.nod) < 0.001 && abs(end.tilt) < 0.001 && abs(end.lift) < 0.001 && abs(end.antenna) < 0.001)
        #expect(move.keys.map(\.at) == move.keys.map(\.at).sorted() && Set(move.keys.map(\.at)).count == move.keys.count)
        #expect(move.faces.first?.at == 0 && move.faces.allSatisfy { $0.at < move.seconds })
        #expect((0.8...2).contains(move.seconds))
        var before = rest, most = 0.0
        for step in 1...Int(move.seconds * 60) {
            let pose = move.pose(after: Double(step) / 60)
            // No jumps between two pictures, and it all stays inside the drawn square.
            #expect(abs((pose.turn - before.turn).remainder(dividingBy: 2 * .pi)) < 0.4 && abs(pose.tilt - before.tilt) < 0.12 && abs(pose.nod - before.nod) < 0.12 && abs(pose.lift - before.lift) < 1.6)
            #expect(abs(pose.tilt) <= 0.3 && abs(pose.nod) <= 0.3 && (-3...8.5).contains(pose.lift))
            most = max(most, abs(pose.turn), abs(pose.nod), abs(pose.tilt))
            before = pose
        }
        #expect(most > 0.12, "one sees it")
    }

    @Test func heGivesWayAndGoesOnFromWhereHeIs() {
        let left = HeadMove.start.pose(after: 0.1, side: 1), right = HeadMove.start.pose(after: 0.1, side: -1)
        #expect(left.turn == -right.turn && left.nod == right.nod && left.turn > 0)
        let from = HeadMove.Pose(turn: 1, nod: 0.2, tilt: 0.1, lift: 4, antenna: 0.3)
        #expect(HeadMove.nods.pose(after: 0, start: from) == from)
        #expect(HeadMove.nods.pose(after: 0.25, start: from) == HeadMove.nods.pose(after: 0.25))
    }

    @Test func noTapIsLikeTheOneBefore() {
        var last: [String] = [], seen: Set<String> = []
        for step in 0..<200 {
            let move = HeadMove.next(after: last, quick: 1, chance: Double((step * 37) % 100) / 100)
            #expect(!last.suffix(3).contains(move.name) && move != .dizzy)
            last.append(move.name)
            seen.insert(move.name)
        }
        #expect(seen.count == HeadMove.all.count && Set(HeadMove.all.map(\.name)).count == HeadMove.all.count)
        #expect(HeadMove.next(after: [], quick: 0, chance: 0) == .hop && HeadMove.next(after: [], quick: 4, chance: 1) == .nods)
        #expect(HeadMove.next(after: [], quick: 5, chance: 0) == .dizzy)
    }

    @Test(arguments: [FaceExpression.sad, .frustrated, .sleepy]) func nobodyLaughsWhileHeIsDown(_ mood: FaceExpression) {
        var last: [String] = []
        for step in 0..<40 {
            let move = HeadMove.next(after: last, quick: mood == .sad ? 9 : 1, chance: Double((step * 37) % 100) / 100, mood: mood)
            #expect(move.name != last.last && move.faces.allSatisfy { ![.happy, .delighted].contains($0.face) })
            last.append(move.name)
        }
        #expect(Set(last).count == HeadMove.fitting(mood).count)
    }

    @Test func strokingGoesBackAndForth() {
        var turning = StrokeSense()
        for step in 0..<60 { let felt = turning.move(to: Double(step) / 60, at: Double(step) / 60); #expect(!felt) }
        var hand = StrokeSense(), felt = 0
        for step in 0..<120 where hand.move(to: 0.3 * sin(Double(step) / 60 * 2 * .pi), at: Double(step) / 60) { felt += 1 }
        #expect(hand.isStroking && felt >= 2)
        // After a rest it begins anew, and a trembling finger is none.
        let late = hand.move(to: 0, at: 9)
        #expect(!late && !hand.isStroking)
        for step in 0..<60 { let felt = hand.move(to: step % 2 == 0 ? 0.05 : -0.05, at: 9 + Double(step) / 60); #expect(!felt) }
    }
}

struct BrainGroupTests {
    private let space = BrainSpace(Brain(nodes: [
        .init(id: "lukas", kind: "identitaet", title: "Lukas"), .init(id: "work", kind: "kategorie", title: "work"), .init(id: "health", kind: "kategorie", title: "health"), .init(id: "t", kind: "thema", title: "Kaffee"),
        .init(id: "1", kind: "erinnerung", title: "Büro in Essen"), .init(id: "2", kind: "erinnerung", title: "Mag Kaffee", text: "Ohne Milch"), .init(id: "3", kind: "erinnerung", title: "Läuft gern"),
        .init(id: "4", kind: "erinnerung", title: "Lose"), .init(id: "5", kind: "erinnerung", title: "Nur Thema"), .init(id: "z", kind: "ziel", title: "Marathon"),
    ], links: [.init("1", "work"), .init("2", "work", weight: 0.2), .init("2", "t", weight: 0.9), .init("3", "health"), .init("5", "t"), .init("z", "lukas"), .init("4", "lukas")]))

    private func shown(_ groups: [BrainGroup]) -> [String] { groups.map { group in (group.hub.map { space.nodes[$0].title } ?? "\(group.area)") + ": " + group.members.map { space.nodes[$0].id }.joined(separator: ",") } }

    @Test func listIndexIsStableAcrossSearches() {
        #expect(space.thoughtCount == 9)
        #expect(space.areaCounts == [.memories: 5, .goals: 1])
        let original = space.listGroups
        #expect(shown(space.groups(in: .memories, matching: "milch")) == ["work: 2"])
        #expect(space.groups(matching: "  ") == original)
        #expect(space.groups() == original)
    }

    @Test func memoriesHangUnderTheirCategory() {
        // The category counts more than a topic, what belongs nowhere comes last, and the headings are no entries.
        #expect(shown(space.groups()) == ["work: 2,1", "health: 3", "Kaffee: 5", "memories: 4", "goals: z"])
        #expect(shown(space.groups(in: .goals)) == ["goals: z"])
        #expect(space.groups(in: .feelings).isEmpty)
    }

    @Test func categoriesGetTheirNames() {
        let brain = Brain(nodes: [.init(id: "k", kind: "kategorie", title: "work"), .init(id: "t", kind: "thema", title: "work")], links: [.init("k", "t")])
        #expect(brain.naming("kategorie") { $0 == "work" ? "Arbeit" : $0 } == Brain(nodes: [.init(id: "k", kind: "kategorie", title: "Arbeit"), .init(id: "t", kind: "thema", title: "work")], links: brain.links))
    }

    @Test func searchLooksIntoTheText() {
        #expect(shown(space.groups(matching: " milch ")) == ["work: 2"])
        #expect(shown(space.groups(matching: "buro essen")) == ["work: 1"])
        #expect(space.groups(matching: "gibt es nicht").isEmpty)
    }

    @Test func nothingIsLostOrTwice() {
        let space = BrainSpace(Brain.demo(german: true)), all = space.groups().flatMap(\.members)
        #expect(all.count == Set(all).count)
        #expect(all.count == space.nodes.count { !$0.isSelf && !$0.isHub })
        #expect(space.groups().map(\.id) == space.groups().map(\.id))
    }
}
