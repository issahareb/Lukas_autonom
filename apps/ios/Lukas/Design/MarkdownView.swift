// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import LukasKit
import SwiftUI

/// An answer from Lukas: text, lists, tables and code as native views.
struct MarkdownView: View {
    let blocks: [MarkdownBlock]
    /// The last characters of an answer that is still being written. They fade in.
    let fresh: Int

    init(text: String) { blocks = MarkdownBlock.parse(text); fresh = 0 }
    init(blocks: [MarkdownBlock], fresh: Int) { self.blocks = blocks; self.fresh = fresh }

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            ForEach(Array(blocks.enumerated()), id: \.offset) { number, block in
                BlockView(block: block, fresh: number == blocks.count - 1 ? fresh : 0).equatable()
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .foregroundStyle(.ink)
        .environment(\.openURL, OpenURLAction { url in
            // An answer can contain foreign text. Links only lead to the web and to mail or phone.
            ["https", "http", "mailto", "tel"].contains(url.scheme?.lowercased() ?? "") ? .systemAction : .discarded
        })
    }
}

/// One paragraph, list, table or piece of code. What has not changed is not drawn again.
private struct BlockView: View, Equatable {
    let block: MarkdownBlock
    let fresh: Int

    nonisolated static func == (one: BlockView, other: BlockView) -> Bool { one.block == other.block && one.fresh == other.fresh }

    var body: some View {
        switch block {
        case .paragraph(let text): inline(text, fresh)
        case .heading(let level, let text):
            inline(text, fresh).font(level <= 1 ? .title2.bold() : level == 2 ? .title3.bold() : .headline)
                .padding(.top, 6).accessibilityAddTraits(.isHeader)
        case .list(let items):
            VStack(alignment: .leading, spacing: 7) {
                ForEach(Array(items.enumerated()), id: \.offset) { number, item in
                    HStack(alignment: .firstTextBaseline, spacing: 9) {
                        marker(item).foregroundStyle(.muted)
                        inline(item.text, number == items.count - 1 ? fresh : 0)
                    }
                    .padding(.leading, CGFloat(item.level) * 18)
                }
            }
        case .quote(let text):
            inline(text, fresh).foregroundStyle(.muted).padding(.leading, 14)
                .overlay(alignment: .leading) { Capsule().fill(Color.glow).frame(width: 3) }
        case .code(let language, let code) where ["math","latex","tex"].contains(language.lowercased()) && code.count <= 500:
            FormulaCard(source: code)
        case .code(_, let code):
            ScrollView(.horizontal, showsIndicators: false) {
                Text(code).font(.system(.footnote, design: .monospaced)).textSelection(.enabled).padding(14)
            }
            .clipShape(.rect(cornerRadius: 16, style: .continuous))
            .background(Color.sunken, in: .rect(cornerRadius: 16, style: .continuous))
        case .table(let header, let rows): table(header, rows)
        case .rule: Divider()
        case .figure(let figure): FigureView(figure: figure)
        case .drawing: FigureComing()
        }
    }

    @ViewBuilder private func marker(_ item: MarkdownBlock.ListItem) -> some View {
        if let checked = item.checked { Image(systemName: checked ? "checkmark.circle.fill" : "circle").font(.subheadline) }
        else if let number = item.number { Text(number).monospacedDigit() }
        else { Image(systemName: "circle.fill").font(.system(size: 5)).baselineOffset(3).accessibilityHidden(true) }
    }

    private func table(_ header: [String], _ rows: [[String]]) -> some View {
        ScrollView(.horizontal, showsIndicators: false) {
            Grid(alignment: .leading, horizontalSpacing: 22, verticalSpacing: 10) {
                GridRow { ForEach(Array(header.enumerated()), id: \.offset) { _, cell in inline(cell).font(.footnote.weight(.semibold)).foregroundStyle(.muted) } }
                ForEach(Array(rows.enumerated()), id: \.offset) { _, row in
                    Divider()
                    GridRow { ForEach(Array(row.enumerated()), id: \.offset) { _, cell in inline(cell).font(.subheadline).monospacedDigit() } }
                }
            }
            .padding(16)
        }
        .clipShape(.rect(cornerRadius: 18, style: .continuous))
        .cardSurface(18)
    }

    private func inline(_ text: String, _ fresh: Int = 0) -> Text {
        let options = AttributedString.MarkdownParsingOptions(interpretedSyntax: .inlineOnlyPreservingWhitespace)
        guard var rich = try? AttributedString(markdown: text, options: options) else { return Text(text) }
        for run in rich.runs where run.link != nil { rich[run.range].swiftUI.underlineStyle = .single }
        var end = rich.endIndex
        for step in 0..<min(fresh, rich.characters.count) {
            let start = rich.characters.index(before: end)
            if rich[start..<end].link == nil { rich[start..<end].swiftUI.foregroundColor = Color.ink.opacity((Double(step) + 0.5) / Double(fresh)) }
            end = start
        }
        return Text(rich)
    }
}
