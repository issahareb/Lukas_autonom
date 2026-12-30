// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import LukasKit
import SwiftUI

extension ReportFacts {
    /// "Tue, 29 December"
    var title: String { date?.formatted(.dateTime.weekday(.abbreviated).day().month(.wide).locale(AppLanguage.locale)) ?? day }

    /// The day in one line: what needs a look, otherwise what happened.
    var line: String {
        if toCheck > 0 { return toCheck == 1 ? t("1 point to look at", "1 Punkt zum Ansehen") : t("\(toCheck) points to look at", "\(toCheck) Punkte zum Ansehen") }
        let calls = callsIn + callsOut
        let parts = [
            chats == 0 ? nil : chats == 1 ? t("1 website answer", "1 Website-Antwort") : t("\(chats) website answers", "\(chats) Website-Antworten"),
            calls == 0 ? nil : calls == 1 ? t("1 call", "1 Anruf") : t("\(calls) calls", "\(calls) Anrufe"),
            actions == 0 ? nil : actions == 1 ? t("1 action", "1 Aktion") : t("\(actions) actions", "\(actions) Aktionen"),
        ].compactMap { $0 }
        return parts.isEmpty ? t("Quiet day", "Ruhiger Tag") : parts.prefix(2).joined(separator: " · ")
    }
}

/// All unread daily reports in one card, a line per day.
struct ReportsCard: View {
    @Environment(AppState.self) private var app
    let inbox: InboxModel
    let open: (Notice) -> Void
    @State private var showsAll = false
    private var shown: [Notice] {
        let reports = inbox.reports
        // A day with something to look at is never folded away.
        return showsAll || reports.count <= 4 ? reports : reports.enumerated().filter { $0.offset < 3 || ($0.element.report?.toCheck ?? 0) > 0 }.map(\.element)
    }
    private var hidden: Int { inbox.reports.count - shown.count }

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            HStack {
                Text(t("Daily reports", "Tagesberichte")).font(.headline).foregroundStyle(.ink).accessibilityAddTraits(.isHeader)
                Spacer()
                Button { Task { await inbox.markReportsRead(); await app.refresh() } } label: {
                    Text(t("Mark all as read", "Alle gelesen")).font(.subheadline.weight(.semibold)).frame(minHeight: 44).contentShape(.rect)
                }
                .buttonStyle(.plain).foregroundStyle(.glowText).disabled(inbox.busy.contains("reports")).accessibilityIdentifier("reports-read")
            }
            .padding(.top, 8).padding(.bottom, 2)
            ForEach(shown) { notice in
                if let facts = notice.report {
                    Button { open(notice) } label: { row(facts) }.buttonStyle(.plain).accessibilityIdentifier("report")
                }
            }
            if hidden > 0 {
                Button { withAnimation(.snappy) { showsAll = true } } label: {
                    Text(t("Show \(hidden) more", "\(hidden) weitere anzeigen")).font(.subheadline.weight(.medium)).frame(maxWidth: .infinity, minHeight: 48).contentShape(.rect)
                }
                .buttonStyle(.plain).foregroundStyle(.muted).overlay(alignment: .top) { Divider().overlay(Color.line) }
            }
        }
        .padding(.horizontal, 18).padding(.bottom, 6).cardSurface()
        .accessibilityElement(children: .contain)
    }

    private func row(_ facts: ReportFacts) -> some View {
        HStack(spacing: 12) {
            VStack(alignment: .leading, spacing: 2) {
                Text(facts.title).font(.subheadline.weight(.semibold)).foregroundStyle(.ink)
                Text(facts.line).font(.footnote).foregroundStyle(facts.toCheck > 0 ? .warn : .muted)
            }
            Spacer(minLength: 0)
            Image(systemName: "chevron.right").font(.footnote.weight(.semibold)).foregroundStyle(.muted).accessibilityHidden(true)
        }
        .frame(minHeight: 60).contentShape(.rect)
        .overlay(alignment: .top) { Divider().overlay(Color.line) }
    }
}

/// One day: first what needs a look, then the numbers.
struct ReportPage: View {
    @Environment(\.dismiss) private var dismiss
    let inbox: InboxModel
    let notice: Notice

    var body: some View {
        ScrollViewReader { page in ScrollView {
            VStack(alignment: .leading, spacing: 20) {
                if let facts = notice.report { ReportBody(facts: facts) }
                NoticeActions(inbox: inbox, notice: notice, becameTaller: { withAnimation(.snappy) { page.scrollTo("actions", anchor: .bottom) } }, wasRead: { dismiss() }).id("actions")
                DisclosureGroup(t("Full text", "Ganzer Text")) {
                    MarkdownView(text: notice.text).font(.footnote).textSelection(.enabled).padding(.top, 8).frame(maxWidth: .infinity, alignment: .leading)
                }
                .font(.subheadline.weight(.medium)).tint(.muted)
            }
            .foregroundStyle(.ink).padding(.horizontal, 18).padding(.top, 8).padding(.bottom, 24)
        } }
        .background(Color.paper).floatingBottom {}
        .navigationTitle(notice.report?.title ?? notice.betreff).navigationBarTitleDisplayMode(.large)
    }
}

struct ReportBody: View {
    let facts: ReportFacts
    var body: some View {
        VStack(alignment: .leading, spacing: 14) {
            if facts.notes.isEmpty {
                Label(t("Nothing needs a look.", "Nichts, was du dir ansehen musst."), systemImage: "checkmark.circle.fill").font(.subheadline.weight(.medium)).foregroundStyle(.glowText)
            } else {
                VStack(alignment: .leading, spacing: 10) {
                    Text(facts.line).font(.headline)
                    ForEach(Array(facts.notes.enumerated()), id: \.offset) { Text($0.element).font(.subheadline).fixedSize(horizontal: false, vertical: true) }
                }
                .padding(16).frame(maxWidth: .infinity, alignment: .leading).background(Color.warnSoft, in: .rect(cornerRadius: 20, style: .continuous))
            }
            LazyVGrid(columns: [GridItem(.flexible(), spacing: 10), GridItem(.flexible())], spacing: 10) {
                number(facts.chats, t("Website answers", "Website-Antworten"))
                number(facts.callsIn + facts.callsOut, t("Calls", "Anrufe"))
                number(facts.requests, t("Phone requests", "Telefonanfragen"))
                number(facts.actions, t("Actions outside", "Aktionen nach außen"))
                number(facts.approvals, t("Decisions", "Entscheidungen"))
                number(facts.modelCalls, t("Model calls", "Modellaufrufe"))
            }
        }
    }

    private func number(_ value: Int, _ name: String) -> some View {
        VStack(alignment: .leading, spacing: 2) {
            Text(value.formatted(.number.locale(AppLanguage.locale))).font(.title2.weight(.bold)).monospacedDigit().foregroundStyle(value == 0 ? .muted : .ink)
            Text(name).font(.caption).foregroundStyle(.muted).lineLimit(2)
        }
        .padding(14).frame(maxWidth: .infinity, minHeight: 76, alignment: .topLeading).background(Color.sunken, in: .rect(cornerRadius: 18, style: .continuous))
        .accessibilityElement(children: .combine)
    }
}
