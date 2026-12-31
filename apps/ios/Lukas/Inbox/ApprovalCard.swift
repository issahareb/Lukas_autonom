// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import LukasKit
import SwiftUI

/// One action that waits for a yes, with everything it will do.
struct ApprovalCard: View {
    @Environment(AppState.self) private var app
    let approval: Approval
    let isBusy: Bool
    let decide: (ApprovalDecision) async -> Void
    @State private var isDeciding = false
    @State private var showsOriginal = false

    private var language: String { AppLanguage.code }

    var body: some View {
        let preview = ApprovalPreview(tool: approval.tool, text: approval.argumentsPreview)
        VStack(alignment: .leading, spacing: 15) {
            HStack(alignment: .top, spacing: 12) {
                RowSymbol(name: ToolLabels.symbol(approval.tool))
                VStack(alignment: .leading, spacing: 3) {
                    // His own sentence first: what he is about to do and why. The kind of action comes below it.
                    let label = ToolLabels.label(approval.tool, .request, language: language), target = preview.target ?? approval.seite
                    Text(preview.intent ?? label).font(.headline).foregroundStyle(.ink).fixedSize(horizontal: false, vertical: true)
                    if let line = preview.intent == nil ? target : [label, target].compactMap({ $0 }).joined(separator: " · ") {
                        Text(line).font(.subheadline).foregroundStyle(.muted).lineLimit(2)
                    }
                }
            }
            .accessibilityElement(children: .combine)
            if let reason = approval.reason, !reason.isEmpty { Text(reason).font(.subheadline).foregroundStyle(.ink) }
            if preview.isBrowserPlan, approval.heikel == true {
                Label(t("Look closely: money, sign-in, sending or deleting", "Genau hinsehen: Geld, Anmeldung, Absenden oder Löschen"), systemImage: "exclamationmark.shield")
                    .font(.footnote.weight(.medium)).foregroundStyle(.ink)
            }
            PreviewFields(preview: preview)
            if preview.text == nil {
                DisclosureGroup(t("All details", "Alle Einzelheiten"), isExpanded: $showsOriginal) {
                    Text(approval.argumentsPreview).font(.system(.caption, design: .monospaced)).foregroundStyle(.muted).textSelection(.enabled)
                        .frame(maxWidth: .infinity, alignment: .leading).padding(.top, 8)
                }
                .font(.footnote).tint(.muted).foregroundStyle(.muted)
            }
            buttons
            Text(t("Valid until \(approval.expiresAt.full)", "Gültig bis \(approval.expiresAt.full)")).font(.caption).foregroundStyle(.muted)
        }
        .padding(18).cardSurface()
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("approval")
    }

    private var buttons: some View {
        VStack(spacing: 9) {
            Button { act(.once) } label: {
                if isDeciding || isBusy { ProgressView().tint(.onAction) } else { Text(t("Allow", "Erlauben")) }
            }
            .buttonStyle(.actionWide).accessibilityIdentifier("allow")
            if approval.offersTaskGrant {
                Button(t("Always allow in this session", "Für diese Sitzung immer erlauben")) { act(.task) }.buttonStyle(.quietWide).accessibilityIdentifier("allow-session")
            }
            Button(t("Decline", "Ablehnen")) { act(.deny) }.buttonStyle(.quietWide).accessibilityIdentifier("deny")
            if approval.offersTaskGrant {
                Text(approval.seite.map { t("“Always” holds in this conversation for \($0). Lukas still asks each time before buying, sending, deleting or signing in.",
                                            "„Immer“ gilt in diesem Gespräch für \($0). Kaufen, Absenden, Löschen und Anmelden fragt Lukas weiter einzeln.") }
                     ?? t("“Always” holds for this kind of action in this conversation. Lukas still asks each time about money, contracts, sending and deleting.",
                          "„Immer“ gilt für diese Art von Aktion in diesem Gespräch. Geld, Verträge, Absenden und Löschen fragt Lukas weiter einzeln."))
                    .font(.footnote).foregroundStyle(.muted).lineLimit(nil).fixedSize(horizontal: false, vertical: true).frame(maxWidth: .infinity, alignment: .leading)
            }
        }
        .lineLimit(1).minimumScaleFactor(0.8)
        .disabled(isDeciding || isBusy)
    }

    private func act(_ decision: ApprovalDecision) {
        isDeciding = true
        Task {
            defer { isDeciding = false }
            if decision != .deny { guard await app.mayDecide(approval) else { return } }
            await decide(decision)
            await app.refresh()
        }
    }
}

struct PreviewFields: View {
    let preview: ApprovalPreview
    private var language: String { AppLanguage.code }

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            if let text = preview.text { long(text, isCode: false) }
            ForEach(Array(preview.fields.enumerated()), id: \.offset) { _, field in
                VStack(alignment: .leading, spacing: 4) {
                    Text(name(field)).font(.caption.weight(.medium)).foregroundStyle(.muted)
                    value(field)
                }
                // Read together: "To, mara@example.com" instead of an address without a name.
                .accessibilityElement(children: isLine(field) ? .combine : .contain)
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    private func isLine(_ field: ApprovalPreview.Field) -> Bool {
        if case .line = field.kind { true } else { false }
    }

    private func name(_ field: ApprovalPreview.Field) -> String {
        if case .payment(_, let merchant, _, _) = field.kind { return t("Pay \(merchant)", "\(merchant) bezahlen") }
        return ToolLabels.field(field.name, language: language)
    }

    @ViewBuilder private func value(_ field: ApprovalPreview.Field) -> some View {
        switch field.kind {
        case .line: Text(field.value).font(.subheadline.weight(.medium)).foregroundStyle(.ink).textSelection(.enabled)
        case .text: long(field.value, isCode: false)
        case .code, .file: long(field.value, isCode: true)
        case .payment(let card, _, let amount, let currency):
            VStack(alignment: .leading, spacing: 3) {
                Text(ApprovalPreview.price(amount, currency, locale: AppLanguage.locale)).font(.title2.weight(.heavy)).foregroundStyle(.ink)
                Label(t("Card no. \(card) from the wallet", "Karte Nr. \(card) aus der Wallet"), systemImage: "creditcard").font(.subheadline).foregroundStyle(.muted)
                Text(t("Card entry only. Check the total and confirm the payment yourself.",
                       "Nur Kartendaten eintragen. Prüfe den Gesamtbetrag und bestätige die Zahlung selbst.")).font(.footnote).foregroundStyle(.muted)
            }
        case .steps(let steps):
            VStack(alignment: .leading, spacing: 8) {
                ForEach(Array(steps.enumerated()), id: \.offset) { index, step in
                    HStack(alignment: .firstTextBaseline, spacing: 9) {
                        Text("\(index + 1).").monospacedDigit().foregroundStyle(.muted)
                        Text("\(Text(ToolLabels.step(step.action, language: language)).foregroundStyle(.muted)) \(Text(step.object).fontWeight(.medium))\(Text(step.place.map { " · \($0)" } ?? "").foregroundStyle(.muted))")
                    }
                    .font(.subheadline).foregroundStyle(.ink).accessibilityElement(children: .combine)
                }
            }
        }
    }

    private func long(_ text: String, isCode: Bool) -> some View { LongText(text: text, isCode: isCode) }
}

/// Long content starts short, but the length is always visible.
private struct LongText: View {
    let text: String
    let isCode: Bool
    @State private var isOpen = false
    private var isLong: Bool { text.count > 420 || text.filter { $0 == "\n" }.count > 9 }

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            Text(text).font(isCode ? .system(.footnote, design: .monospaced) : .subheadline).foregroundStyle(.ink)
                .lineLimit(isLong && !isOpen ? 9 : nil).textSelection(.enabled)
            if isLong {
                Button(isOpen ? t("Show less", "Weniger zeigen") : t("Show all \(text.count) characters", "Alle \(text.count) Zeichen zeigen")) { withAnimation(.snappy) { isOpen.toggle() } }
                    .font(.footnote.weight(.semibold))
            }
        }
        .padding(13).frame(maxWidth: .infinity, alignment: .leading)
        .background(Color.sunken, in: .rect(cornerRadius: 16, style: .continuous))
    }
}
