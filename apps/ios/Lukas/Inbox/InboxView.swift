// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import LukasKit
import SwiftUI

/// Everything that waits for a person: actions that need a yes and messages from Lukas.
struct InboxView: View {
    @Environment(AppState.self) private var app
    @State private var showsPast = false
    @State private var report: Notice?
    @State private var review: Approval?
    @State private var acting = false
    @State private var result: String?
    @Environment(\.scenePhase) private var phase

    var body: some View {
        NavigationStack {
            Group { if let inbox = app.inbox { list(inbox) } }
                .background(Color.paper)
                .navigationTitle(t("Inbox", "Posteingang"))
                .navigationDestination(isPresented: $showsPast) { if let inbox = app.inbox { PastView(inbox: inbox) } }
                .navigationDestination(item: $report) { report in if let inbox = app.inbox { ReportPage(inbox: inbox, notice: report) } }
                .toolbar {
                    ToolbarItem(placement: .topBarTrailing) {
                        Button { showsPast = true } label: { Image(systemName: "clock.arrow.circlepath").accessibilityLabel(t("Done", "Erledigt")) }
                    }
                }
        }
        .task(id: noticeID) {
            guard let tap = app.approvalTap, noticeID == tap.id, !acting else { return }
            await handle(tap)
        }
        .sheet(item: $review) { request in
            NavigationStack {
                ScrollView {
                    ApprovalCard(approval: request, isBusy: acting, decide: { choice in
                        guard let ref = request.notificationRef else { return }
                        review = nil
                        await submit(request, choice, ref)
                    }, onceOnly: true).padding()
                }
                .navigationTitle(t("Approval #", "Freigabe #") + String(request.id))
                .navigationBarTitleDisplayMode(.inline)
                .toolbar { ToolbarItem(placement: .cancellationAction) {
                    Button(t("Close", "Schließen")) { review = nil }
                } }
            }
        }
        .alert(t("Approval", "Freigabe"), isPresented: Binding(get: { result != nil }, set: { if !$0 { result = nil } })) {
            Button("OK") { result = nil }
        } message: { Text(result ?? "") }
    }

    private var noticeID: UUID? {
        guard phase == .active, app.tab == .inbox, !app.isLocked, !app.isSignedOut,
              app.reminds, !app.isHosted, !app.isDemo, !acting else { return nil }
        return app.approvalTap?.id
    }
    private var unavailable: String {
        t("No decision saved. Check the current request in your inbox.",
          "Keine Entscheidung gespeichert. Prüfe den aktuellen Stand im Posteingang.")
    }

    private func handle(_ tap: ApprovalTap) async {
        guard let service = app.service as? HTTPLukas else { return }
        showsPast = false
        review = nil
        report = nil
        result = nil
        let requests = try? await service.approvals(conversation: nil)
        guard !Task.isCancelled, noticeID == tap.id, app.service === service else { return }
        guard tap.deadline > .now, let request = requests?.first(where: { $0.matchesNotice(tap.reference) }) else {
            app.approvalTap = nil
            result = unavailable
            return
        }
        // Consume once before any authentication prompt or network write.
        app.approvalTap = nil
        guard let decision = tap.decision, decision == .deny || !request.needsNoticeReview else {
            review = request
            return
        }
        // The view task ends when the pending tap is cleared.
        Task { await submit(request, decision, tap.reference) }
    }

    private func submit(_ request: Approval, _ decision: ApprovalDecision, _ reference: String) async {
        guard !acting, !app.isLocked, !app.isSignedOut, !app.isHosted, app.reminds,
              app.tab == .inbox, let service = app.service as? HTTPLukas else { return }
        acting = true
        defer { acting = false }
        do {
            _ = try await service.decideFromNotice(request, decision, reference: reference)
            guard app.service === service else { return }
            result = decision == .deny ? t("Request declined.", "Anfrage abgelehnt.")
                                       : t("Approved once.", "Einmal genehmigt.")
        } catch {
            if app.service === service { result = unavailable }
        }
        await app.refresh()
    }

    private func list(_ inbox: InboxModel) -> some View {
        @Bindable var inbox = inbox
        return ScrollViewReader { page in ScrollView {
            LazyVStack(alignment: .leading, spacing: 16) {
                if let error = inbox.error {
                    ProblemNote(text: error == .unauthorized ? t("The access code no longer works.", "Der Zugangscode gilt nicht mehr.") : t("Lukas cannot be reached.", "Lukas ist nicht erreichbar."),
                                action: (t("Try again", "Nochmal"), { Task { await app.refresh() } }))
                }
                if !inbox.openApprovals.isEmpty {
                    heading(t("Needs your decision", "Braucht deine Entscheidung"))
                    ForEach(inbox.openApprovals) { approval in
                        ApprovalCard(approval: approval, isBusy: inbox.busy.contains("a\(approval.id)")) { await inbox.decide(approval, $0) }
                    }
                }
                if !inbox.messages.isEmpty {
                    heading(t("Notifications", "Meldungen"))
                    ForEach(inbox.messages) { notice in
                        // The choices make the card taller. All of them move above the bar.
                        NoticeCard(inbox: inbox, notice: notice) { withAnimation(.snappy) { page.scrollTo("notice \(notice.id)") } }.id("notice \(notice.id)")
                    }
                }
                if !inbox.reports.isEmpty { ReportsCard(inbox: inbox) { report = $0 }.padding(.top, 10) }
            }
            .padding(.horizontal, 18).padding(.bottom, 24)
        } }
        .solidTopEdge().floatingBottom {}
        .overlay {
            if !inbox.isLoaded && inbox.error == nil { ProgressView() }
            else if inbox.isLoaded && inbox.count == 0 && inbox.reports.isEmpty && inbox.error == nil {
                VStack(spacing: 16) {
                    Portrait(expression: .sleepy, size: 124)
                    Text(t("Nothing is waiting", "Nichts wartet auf dich")).font(.title2.weight(.heavy))
                    Text(t("When Lukas needs a decision, it appears here.", "Wenn Lukas eine Entscheidung braucht, steht sie hier.")).font(.subheadline).foregroundStyle(.muted).multilineTextAlignment(.center)
                }
                .foregroundStyle(.ink).padding(32)
            }
        }
        .refreshable { await app.refresh() }
        .task(id: app.tab) { if app.tab == .inbox { await app.refresh() } }
        .alert(t("Not saved. The list shows the current state.", "Nicht gespeichert. Die Liste zeigt den aktuellen Stand."), isPresented: $inbox.decisionFailed) {}
    }

    private func heading(_ text: String) -> some View {
        Text(text).font(.title3.weight(.bold)).foregroundStyle(.ink).padding(.top, 10).accessibilityAddTraits(.isHeader)
    }
}

struct NoticeCard: View {
    let inbox: InboxModel
    let notice: Notice
    let becameTaller: () -> Void
    /// A long message shows its beginning first.
    @State private var showsAll = false
    private var isLong: Bool { notice.text.count > 260 || notice.text.count(where: \.isNewline) > 5 }

    var body: some View {
        VStack(alignment: .leading, spacing: 13) {
            HStack(alignment: .top, spacing: 12) {
                RowSymbol(name: notice.dringend ? "exclamationmark" : "text.bubble", color: notice.dringend ? .warn : .glowText, surface: notice.dringend ? .warnSoft : .glowSoft)
                VStack(alignment: .leading, spacing: 3) {
                    Text(notice.betreff).font(.headline).foregroundStyle(.ink)
                    HStack(spacing: 6) {
                        if notice.dringend { Text(t("Urgent", "Dringend")).fontWeight(.semibold).foregroundStyle(.warn) }
                        Text(notice.createdAt.short).foregroundStyle(.muted)
                    }
                    .font(.caption)
                }
            }
            if isLong && !showsAll {
                Button { withAnimation(.snappy) { showsAll = true } } label: {
                    VStack(alignment: .leading, spacing: 8) {
                        MarkdownView(text: notice.text).font(.subheadline).fixedSize(horizontal: false, vertical: true)
                            .frame(maxWidth: .infinity, maxHeight: 88, alignment: .topLeading).clipped()
                            .mask(LinearGradient(stops: [.init(color: .black, location: 0.55), .init(color: .clear, location: 1)], startPoint: .top, endPoint: .bottom))
                        Text(t("Read all", "Ganz lesen")).font(.footnote.weight(.semibold)).foregroundStyle(.glowText)
                    }
                    .contentShape(.rect)
                }
                .buttonStyle(.plain)
            } else { MarkdownView(text: notice.text).font(.subheadline).textSelection(.enabled) }
            NoticeActions(inbox: inbox, notice: notice, becameTaller: becameTaller)
        }
        .padding(18).cardSurface()
        .accessibilityElement(children: .contain)
    }
}

/// Reply or "read", and a question about it.
struct NoticeActions: View {
    @Environment(AppState.self) private var app
    let inbox: InboxModel
    let notice: Notice
    let becameTaller: () -> Void
    var wasRead: () -> Void = {}
    @State private var mode: Mode?
    @State private var text = ""
    @FocusState private var isWriting: Bool
    private enum Mode { case answer, question }
    private var isBusy: Bool { inbox.busy.contains("n\(notice.id)") }

    var body: some View {
        if let mode { field(mode) } else { buttons }
    }

    private var buttons: some View {
        HStack(spacing: 9) {
            if notice.onlyRead {
                Button(t("Mark as read", "Gelesen")) { Task { await inbox.markRead(notice); wasRead(); await app.refresh() } }.buttonStyle(.actionWide)
            } else {
                Button(t("Reply", "Antworten")) { open(.answer) }.buttonStyle(.actionWide)
            }
            Button(t("Ask about this", "Rückfrage")) { open(.question) }.buttonStyle(.quietWide)
        }
        .lineLimit(1).minimumScaleFactor(0.8).disabled(isBusy)
    }

    /// A question can also be picked, so the keyboard does not cover the choices.
    private func open(_ new: Mode) {
        withAnimation(.snappy(duration: 0.25)) { mode = new } completion: { if new == .question { becameTaller() } }
        isWriting = new == .answer
    }

    private var questions: [String] {
        [t("Explain this in simple words.", "Erklär mir das in einfachen Worten."),
         notice.onlyRead ? t("What of this matters?", "Was davon ist wichtig?") : t("Can you solve this yourself?", "Kannst du das selbst lösen?"),
         t("What should I do now?", "Was soll ich jetzt tun?")]
    }

    private func field(_ mode: Mode) -> some View {
        VStack(alignment: .leading, spacing: 11) {
            if mode == .question {
                ForEach(questions, id: \.self) { question in
                    Button { app.ask(about: notice, question) } label: {
                        Text(question).font(.subheadline.weight(.medium)).multilineTextAlignment(.leading).padding(.horizontal, 16).padding(.vertical, 10)
                            .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading).background(Color.glowSoft, in: .rect(cornerRadius: 22, style: .continuous))
                    }
                    .buttonStyle(.plain).foregroundStyle(.glowText)
                }
            }
            // The button sits in the field, so it stays above the keyboard.
            HStack(alignment: .bottom, spacing: 4) {
                TextField(mode == .answer ? t("Your reply", "Deine Antwort") : t("Your question", "Deine Frage"), text: $text, axis: .vertical)
                    .lineLimit(1...8).focused($isWriting).padding(.leading, 16).padding(.vertical, 13)
                Button { send(mode) } label: {
                    Image(systemName: "arrow.up").font(.body.weight(.bold)).foregroundStyle(.onAction).frame(width: 36, height: 36).background(Color.action, in: .circle)
                        .frame(width: 46, height: 46).contentShape(.circle)
                }
                .buttonStyle(.plain).disabled(clean.isEmpty || isBusy).opacity(clean.isEmpty || isBusy ? 0.4 : 1).accessibilityLabel(t("Send", "Senden"))
            }
            .background(Color.sunken, in: .rect(cornerRadius: 23, style: .continuous))
            HStack(spacing: 12) {
                Text(mode == .answer ? t("Settles the notification. Lukas works with your reply.", "Erledigt die Meldung. Lukas arbeitet mit deiner Antwort weiter.")
                                     : t("Opens a conversation. The notification stays open.", "Öffnet ein Gespräch. Die Meldung bleibt offen."))
                    .font(.caption).foregroundStyle(.muted).frame(maxWidth: .infinity, alignment: .leading)
                Button { withAnimation(.snappy) { self.mode = nil }; text = "" } label: { Text(t("Cancel", "Abbrechen")).font(.footnote.weight(.semibold)).frame(minHeight: 44).contentShape(.rect) }
                    .buttonStyle(.plain).foregroundStyle(.glowText)
            }
        }
    }

    private var clean: String { text.trimmingCharacters(in: .whitespacesAndNewlines) }

    private func send(_ mode: Mode) {
        guard !clean.isEmpty else { return }
        if mode == .question { app.ask(about: notice, clean); return }
        Task {
            if await inbox.answer(notice, clean) { self.mode = nil; text = "" }
            await app.refresh()
        }
    }
}

private struct PastView: View {
    let inbox: InboxModel
    var body: some View {
        List {
            Section(t("Decisions", "Entscheidungen")) {
                ForEach(inbox.decided) { approval in
                    DisclosureGroup {
                        PreviewFields(preview: ApprovalPreview(tool: approval.tool, text: approval.argumentsPreview)).padding(.vertical, 8)
                    } label: {
                        row(ToolLabels.label(approval.tool, .request, language: AppLanguage.code), state(approval), approval.decidedAt ?? approval.expiresAt)
                    }
                    .listRowBackground(Color.card)
                }
                if inbox.decided.isEmpty { empty }
            }
            let settled = inbox.notices.filter { !$0.isOpen }.sorted { $0.createdAt > $1.createdAt }
            Section(t("Notifications", "Meldungen")) {
                ForEach(settled) { notice in
                    DisclosureGroup {
                        VStack(alignment: .leading, spacing: 10) {
                            if let facts = notice.report { ReportBody(facts: facts) } else { MarkdownView(text: notice.text).font(.subheadline) }
                            if let answer = notice.antwort, !answer.isEmpty { Text(t("Your reply: \(answer)", "Deine Antwort: \(answer)")).font(.subheadline.weight(.medium)) }
                        }
                        .padding(.vertical, 8)
                    } label: { row(notice.betreff, notice.antwort?.isEmpty == false ? t("Replied", "Beantwortet") : t("Read", "Gelesen"), notice.erledigtAt ?? notice.createdAt) }
                    .listRowBackground(Color.card)
                }
                if settled.isEmpty { empty }
            }
        }
        .scrollContentBackground(.hidden).background(Color.paper).foregroundStyle(.ink).floatingBottom {}
        .navigationTitle(t("Done", "Erledigt")).navigationBarTitleDisplayMode(.inline)
    }

    private var empty: some View { Text(t("Nothing yet", "Noch nichts")).foregroundStyle(.muted).listRowBackground(Color.card) }

    private func row(_ title: String, _ state: String, _ date: Date) -> some View {
        VStack(alignment: .leading, spacing: 3) {
            Text(title).font(.subheadline.weight(.medium)).lineLimit(2)
            Text("\(state) · \(date.short)").font(.caption).foregroundStyle(.muted)
        }
    }

    private func state(_ approval: Approval) -> String {
        if approval.status == "denied" { return t("Declined", "Abgelehnt") }
        if approval.status == "pending" || approval.status == "expired" { return t("Expired", "Abgelaufen") }
        return approval.geltung == "auftrag" ? t("Allowed for the task", "Für den Auftrag erlaubt") : t("Allowed", "Erlaubt")
    }
}
