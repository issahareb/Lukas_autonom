// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import Foundation

/// Some of what Lukas knows under one heading.
public struct BrainGroup: Identifiable, Equatable, Sendable {
    public let id: String
    public let area: Brain.Area
    /// The number of the cell that holds the group together. nil: what belongs nowhere else.
    public let hub: Int?
    /// The numbers of the cells, the best connected ones first.
    public let members: [Int]
}

extension BrainSpace {
    /// Everything he knows as a list with headings, area by area and the largest groups first.
    public func groups(in only: Brain.Area? = nil, matching search: String = "") -> [BrainGroup] {
        let words = search.split(whereSeparator: \.isWhitespace)
        if words.isEmpty {
            guard let only else { return listGroups }
            return listGroups.filter { $0.area == only }
        }
        // Filtering preserves the already sorted members. Only the relative
        // sizes of groups can change the order of the headings.
        var matches: [BrainGroup] = []
        for group in listGroups where only == nil || group.area == only {
            var members: [Int] = []
            for number in group.members {
                if Task.isCancelled { return [] }
                let node = nodes[number]
                if words.allSatisfy({ word in
                    node.title.range(of: word, options: [.caseInsensitive, .diacriticInsensitive]) != nil ||
                    node.text.range(of: word, options: [.caseInsensitive, .diacriticInsensitive]) != nil
                }) { members.append(number) }
            }
            if !members.isEmpty {
                matches.append(BrainGroup(id: group.id, area: group.area, hub: group.hub, members: members))
            }
        }
        return matches.sorted(by: Self.before)
    }

    func makeGroups() -> [BrainGroup] {
        var found: [String: (area: Brain.Area, hub: Int?, members: [Int])] = [:]
        for number in nodes.indices {
            let node = nodes[number]
            guard !node.isSelf, !node.isHub else { continue }
            let hub = hub(of: number), id = "\(node.area.rawValue)/" + (hub.map { nodes[$0].id } ?? "")
            found[id, default: (node.area, hub, [])].members.append(number)
        }
        return found.map { id, group in
            BrainGroup(id: id, area: group.area, hub: group.hub, members: group.members.sorted {
                (linksOf[$0].count, nodes[$1].title, $1) > (linksOf[$1].count, nodes[$0].title, $0)
            })
        }
        .sorted(by: Self.before)
    }

    private static func before(_ a: BrainGroup, _ b: BrainGroup) -> Bool {
        if a.area != b.area { return a.area.rawValue < b.area.rawValue }
        if (a.hub == nil) != (b.hub == nil) { return b.hub == nil }
        return (a.members.count, b.id) > (b.members.count, a.id)
    }

    /// A memory hangs on one category and on several topics. The category says more.
    private func hub(of number: Int) -> Int? {
        func rank(_ kind: String) -> Int { kind == "thema" ? 0 : 1 }
        return linksOf[number].map { (hub: links[$0].from == number ? links[$0].to : links[$0].from, weight: links[$0].weight) }
            .filter { nodes[$0.hub].isHub }
            .max { (rank(nodes[$0.hub].kind), $0.weight, $1.hub) < (rank(nodes[$1.hub].kind), $1.weight, $0.hub) }?.hub
    }
}
