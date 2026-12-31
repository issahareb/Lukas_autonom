// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import Foundation

/// Cuts an answer into blocks. The app draws each block natively; the inline part
/// (bold, links, code) is left to the system.
public enum MarkdownBlock: Equatable, Hashable, Sendable {
    case paragraph(String)
    case heading(level: Int, String)
    case list(items: [ListItem])
    case quote(String)
    case code(language: String, String)
    case table(header: [String], rows: [[String]])
    case rule
    /// A chart or a calculator that Lukas drew.
    case figure(ChatFigure)
    /// One that is still being written.
    case drawing

    public struct ListItem: Equatable, Hashable, Sendable {
        public var level: Int
        /// "1." for numbered items, nil for a bullet.
        public var number: String?
        /// A task: open or done.
        public var checked: Bool?
        public var text: String
    }

    public static func parse(_ text: String) -> [MarkdownBlock] {
        var blocks: [MarkdownBlock] = []
        var paragraph: [String] = []
        let lines = text.replacingOccurrences(of: "\r\n", with: "\n").components(separatedBy: "\n")
        func close() {
            if !paragraph.isEmpty { blocks.append(.paragraph(paragraph.joined(separator: "\n"))) }
            paragraph = []
        }
        var index = 0
        while index < lines.count {
            let line = lines[index]
            let bare = line.trimmingCharacters(in: .whitespaces)
            if bare.hasPrefix("```") || bare.hasPrefix("~~~") {
                close()
                let fence = String(bare.prefix(3))
                var content: [String] = []
                index += 1
                // An answer that is still being written has no closing fence yet.
                while index < lines.count, !lines[index].trimmingCharacters(in: .whitespaces).hasPrefix(fence) {
                    content.append(lines[index])
                    index += 1
                }
                let language = bare.dropFirst(3).trimmingCharacters(in: .whitespaces), code = content.joined(separator: "\n")
                if ChatFigure.languages.contains(language), index >= lines.count { blocks.append(ChatFigure(language: language, code).map(MarkdownBlock.figure) ?? .drawing) }
                else { blocks.append(ChatFigure(language: language, code).map(MarkdownBlock.figure) ?? .code(language: language, code)) }
            } else if bare.isEmpty {
                close()
            } else if let hit = bare.wholeMatch(of: #/(#{1,6})\s+(.+?)\s*#*/#) {
                close()
                blocks.append(.heading(level: hit.1.count, String(hit.2)))
            } else if bare.wholeMatch(of: #/(\*\s*){3,}|(-\s*){3,}|(_\s*){3,}/#) != nil {
                close()
                blocks.append(.rule)
            } else if bare.hasPrefix(">") {
                close()
                var quote: [String] = []
                while index < lines.count, lines[index].trimmingCharacters(in: .whitespaces).hasPrefix(">") {
                    quote.append(String(lines[index].trimmingCharacters(in: .whitespaces).dropFirst()).trimmingCharacters(in: .whitespaces))
                    index += 1
                }
                blocks.append(.quote(quote.joined(separator: "\n")))
                continue
            } else if bare.contains("|"), index + 1 < lines.count, Self.isDivider(lines[index + 1]) {
                close()
                let header = Self.cells(bare)
                var rows: [[String]] = []
                index += 2
                while index < lines.count, lines[index].contains("|"), !lines[index].trimmingCharacters(in: .whitespaces).isEmpty {
                    var row = Self.cells(lines[index])
                    while row.count < header.count { row.append("") }
                    rows.append(Array(row.prefix(header.count)))
                    index += 1
                }
                blocks.append(.table(header: header, rows: rows))
                continue
            } else if Self.item(line) != nil {
                close()
                var items: [ListItem] = []
                while index < lines.count {
                    if let item = Self.item(lines[index]) { items.append(item) }
                    else if !items.isEmpty, lines[index].hasPrefix("  "), !lines[index].trimmingCharacters(in: .whitespaces).isEmpty {
                        items[items.count - 1].text += "\n" + lines[index].trimmingCharacters(in: .whitespaces)
                    } else if lines[index].trimmingCharacters(in: .whitespaces).isEmpty, index + 1 < lines.count, Self.item(lines[index + 1]) != nil {
                        // One blank line between items does not end the list.
                    } else { break }
                    index += 1
                }
                blocks.append(.list(items: items))
                continue
            } else {
                paragraph.append(bare)
            }
            index += 1
        }
        close()
        return blocks
    }

    private static func item(_ line: String) -> ListItem? {
        guard let hit = line.wholeMatch(of: #/(\s*)(?:([-*+•])|(\d{1,4})[.)])\s+(.+)/#) else { return nil }
        let indent = hit.1.reduce(0) { $0 + ($1 == "\t" ? 4 : 1) }
        var text = String(hit.4)
        var checked: Bool?
        if text.hasPrefix("[ ] ") { checked = false; text.removeFirst(4) }
        else if text.hasPrefix("[x] ") || text.hasPrefix("[X] ") { checked = true; text.removeFirst(4) }
        return ListItem(level: min(indent / 2, 4), number: hit.3.map { "\($0)." }, checked: checked, text: text)
    }

    private static func isDivider(_ line: String) -> Bool {
        line.contains("-") && line.trimmingCharacters(in: .whitespaces).wholeMatch(of: #/\|?(\s*:?-+:?\s*\|)*\s*:?-+:?\s*\|?/#) != nil
    }

    private static func cells(_ line: String) -> [String] {
        var text = line.trimmingCharacters(in: .whitespaces)
        if text.hasPrefix("|") { text.removeFirst() }
        if text.hasSuffix("|") && !text.hasSuffix("\\|") { text.removeLast() }
        return text.replacingOccurrences(of: "\\|", with: "\u{1}").components(separatedBy: "|")
            .map { $0.replacingOccurrences(of: "\u{1}", with: "|").trimmingCharacters(in: .whitespaces) }
    }
}
