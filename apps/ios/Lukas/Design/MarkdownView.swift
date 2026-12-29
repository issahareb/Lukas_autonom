// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import LukasKit
import SwiftUI

/// An answer from Lukas: text, lists, tables and code as native views.
struct MarkdownView: View {
    let text: String

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            ForEach(Array(MarkdownBlock.parse(text).enumerated()), id: \.offset) { _, block in view(block) }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .foregroundStyle(.ink)
        .environment(\.openURL, OpenURLAction { url in
            // An answer can contain foreign text. Links only lead to the web and to mail or phone.
            ["https", "http", "mailto", "tel"].contains(url.scheme?.lowercased() ?? "") ? .systemAction : .discarded
        })
    }

    @ViewBuilder private func view(_ block: MarkdownBlock) -> some View {
        switch block {
        case .paragraph(let text): inline(text)
        case .heading(let level, let text):
            inline(text).font(level <= 1 ? .title2.bold() : level == 2 ? .title3.bold() : .headline)
                .padding(.top, 6).accessibilityAddTraits(.isHeader)
        case .list(let items):
            VStack(alignment: .leading, spacing: 7) {
                ForEach(Array(items.enumerated()), id: \.offset) { _, item in
                    HStack(alignment: .firstTextBaseline, spacing: 9) {
                        marker(item).foregroundStyle(.muted)
                        inline(item.text)
                    }
                    .padding(.leading, CGFloat(item.level) * 18)
                }
            }
        case .quote(let text):
            inline(text).foregroundStyle(.muted).padding(.leading, 14)
                .overlay(alignment: .leading) { Capsule().fill(Color.lime).frame(width: 3) }
        case .code(_, let code):
            ScrollView(.horizontal, showsIndicators: false) {
                Text(code).font(.system(.footnote, design: .monospaced)).textSelection(.enabled).padding(14)
            }
            .clipShape(.rect(cornerRadius: 16, style: .continuous))
            .background(Color.sunken, in: .rect(cornerRadius: 16, style: .continuous))
        case .table(let header, let rows): table(header, rows)
        case .rule: Divider()
        }
    }

    @ViewBuilder private func marker(_ item: MarkdownBlock.ListItem) -> some View {
        if let checked = item.checked { Image(systemName: checked ? "checkmark.circle.fill" : "circle").font(.subheadline) }
        else if let number = item.number { Text(number).monospacedDigit() }
        else { Text("•") }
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

    private func inline(_ text: String) -> Text {
        let options = AttributedString.MarkdownParsingOptions(interpretedSyntax: .inlineOnlyPreservingWhitespace)
        guard var rich = try? AttributedString(markdown: text, options: options) else { return Text(text) }
        for run in rich.runs where run.link != nil { rich[run.range].swiftUI.underlineStyle = .single }
        return Text(rich)
    }
}
