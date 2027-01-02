// SPDX-License-Identifier: AGPL-3.0-only
import LukasKit
import SwiftUI

struct FeedbackSettings: View {
    @Environment(AppState.self) private var app
    @AppStorage("feedback.edge") private var edge = true
    @State private var draft: Draft?
    private struct Draft: Identifiable {
        let id = UUID()
        let service: HTTPLukas
        let context: (FeedbackScreen, FeedbackAction?)
    }

    var body: some View {
        if let service = app.service as? HTTPLukas, !app.isSignedOut {
            Section {
                Button {
                    draft = Draft(service: service, context: app.feedback.snapshot(app))
                } label: {
                    Label(t("Write feedback", "Feedback schreiben"), systemImage: "bubble.left.and.text.bubble.right.fill")
                }.accessibilityIdentifier("feedback-write")
                .sheet(item: $draft) { item in FeedbackEditor(service: item.service, snapshot: item.context) }
                Toggle(t("Show feedback button at edge", "Feedback am Rand anzeigen"), isOn: $edge)
                    .accessibilityIdentifier("feedback-toggle")
                if !app.isHosted || app.account?.owner == true {
                    NavigationLink {
                        FeedbackInbox(service: service).feedbackPage(.feedbackInbox)
                    } label: {
                        Label(t("Feedback inbox", "Feedback-Eingang"), systemImage: "tray")
                    }
                }
            } header: {
                Text("Feedback")
            } footer: {
                if edge {
                    Text(t("Drag the bubble up or down. Drag past the centre to switch sides.",
                           "Ziehe die Sprechblase höher oder tiefer. Ziehe über die Mitte, um die Seite zu wechseln."))
                }
            }
        }
    }
}

struct FeedbackEditor: View {
    @Environment(AppState.self) private var app
    @Environment(\.dismiss) private var dismiss
    let service: HTTPLukas
    let snapshot: (FeedbackScreen, FeedbackAction?)
    @FocusState private var editing: Bool
    @State private var text = ""
    @State private var include = true
    @State private var busy = false
    @State private var failed = false
    @State private var sent = false
    @State private var discard = false
    @State private var request = UUID()

    private var active: Bool { (app.service as? HTTPLukas) === service && !app.isSignedOut }
    private var empty: Bool { text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty }
    private var tooLong: Bool { text.unicodeScalars.count > 12000 }
    private var build: String {
        let value = Bundle.main.infoDictionary?["CFBundleVersion"] as? String ?? ""
        return value.range(of: #"^[0-9.]{1,32}$"#, options: .regularExpression) == nil ? "" : value
    }
    var body: some View {
        NavigationStack {
            Group {
                if !active || app.isLocked { Color.clear }
                else if sent {
                    ContentUnavailableView(t("Feedback received", "Feedback angekommen"), systemImage: "checkmark.circle")
                } else {
                    ScrollView {
                        VStack(alignment: .leading, spacing: 14) {
                            TextField(t("What did you notice? Even a few words help.", "Was ist dir aufgefallen? Ein paar Worte reichen."),
                                      text: $text, axis: .vertical)
                                .lineLimit(4...12).focused($editing)
                                .padding(14).background(.quaternary, in: RoundedRectangle(cornerRadius: 16))
                                .accessibilityIdentifier("feedback-text")
                            if tooLong { Text(t("Maximum 12,000 characters", "Maximal 12.000 Zeichen")).foregroundStyle(.red) }
                            Toggle(t("Include context", "Kontext mitsenden"), isOn: $include)
                            if include {
                                LabeledContent(t("Screen", "Bildschirm"), value: snapshot.0.label)
                                if let action = snapshot.1 { LabeledContent(t("Last action", "Letzte Aktion"), value: action.label) }
                                if !build.isEmpty { LabeledContent("Build", value: build) }
                            }
                            Text(app.isHosted
                                ? t("Your feedback goes to the operator with your account and time. No screenshots or chat history.",
                                    "Der Betreiber erhält dein Feedback mit Konto und Uhrzeit. Keine Screenshots oder Chatverläufe.")
                                : t("Your note goes to your connected server with the time.", "Deine Notiz geht mit Uhrzeit an deinen verbundenen Server."))
                                .font(.footnote).foregroundStyle(.secondary)
                            if failed {
                                Text(t("Delivery not confirmed. You can try again.", "Versand nicht bestätigt. Du kannst es erneut versuchen."))
                                    .foregroundStyle(.orange).accessibilityIdentifier("feedback-error")
                            }
                        }.padding().disabled(busy)
                    }.scrollDismissesKeyboard(.interactively)
                }
            }
            .navigationTitle("Feedback").navigationBarTitleDisplayMode(.inline).privacySensitive()
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button(sent ? t("Done", "Fertig") : t("Close", "Schließen")) {
                        if !sent && !empty { discard = true } else { dismiss() }
                    }.disabled(busy)
                }
                if !sent {
                    ToolbarItem(placement: .confirmationAction) {
                        if busy { ProgressView() }
                        else {
                            Button(t("Send", "Senden")) { Task { await submit() } }
                                .disabled(!active || app.isLocked || empty || tooLong)
                                .accessibilityIdentifier("feedback-send")
                        }
                    }
                }
            }
            .confirmationDialog(t("Discard feedback?", "Feedback verwerfen?"), isPresented: $discard, titleVisibility: .visible) {
                Button(t("Discard", "Verwerfen"), role: .destructive) { dismiss() }
                Button(t("Keep writing", "Weiterschreiben"), role: .cancel) {}
            }
        }
        .interactiveDismissDisabled(busy || (!empty && !sent))
        .onAppear { app.feedbackOpen = true; editing = true }
        .onDisappear { app.feedbackOpen = false }
        .onChange(of: active) { _, same in if !same { text = ""; dismiss() } }
        .onChange(of: text) { _, _ in request = UUID(); failed = false }
        .onChange(of: include) { _, _ in request = UUID(); failed = false }
    }
    private func submit() async {
        guard active, !app.isLocked, !empty, !tooLong, !busy, !sent else { return }
        busy = true
        editing = false
        defer { busy = false }
        do {
            try await service.writeFeedback(text, request: request, screen: include ? snapshot.0.rawValue : "",
                action: include ? (snapshot.1?.rawValue ?? "") : "", build: include ? build : "")
            text = ""
            sent = true
        } catch { failed = true }
    }
}

struct FeedbackInbox: View {
    @Environment(AppState.self) private var app
    let service: HTTPLukas
    @State private var items: [HTTPLukas.FeedbackPage.Note] = []
    @State private var next: String?
    @State private var loading = false
    @State private var failed = false
    @State private var loaded = false
    private var allowed: Bool {
        (app.service as? HTTPLukas) === service && !app.isSignedOut && !app.isLocked &&
            (!app.isHosted || app.account?.owner == true)
    }
    var body: some View {
        List {
            if allowed {
                ForEach(items) { item in
                    VStack(alignment: .leading, spacing: 6) {
                        Text(verbatim: item.email ?? item.account.map { String($0.uuidString.prefix(8)) } ?? service.address.host)
                            .font(.headline)
                        Text(item.at.formatted(date: .abbreviated, time: .shortened)).font(.caption)
                        Text(verbatim: item.body).textSelection(.enabled).padding(.vertical, 4)
                        if let screen = FeedbackScreen(rawValue: item.screen) {
                            Label(screen.label, systemImage: "rectangle.on.rectangle").font(.subheadline)
                        }
                        if let action = FeedbackAction(rawValue: item.action) {
                            Label(action.label, systemImage: "hand.tap").font(.subheadline)
                        }
                        if !item.build.isEmpty { Text("Build " + item.build).font(.caption).foregroundStyle(.secondary) }
                    }.privacySensitive().padding(.vertical, 5)
                }
                if loading { ProgressView() }
                else if failed { Button(t("Retry", "Neu laden")) { Task { await load(next) } } }
                else if let next { Button(t("Older feedback", "Älteres Feedback")) { Task { await load(next) } } }
                else if loaded && items.isEmpty { Text(t("No feedback yet", "Noch kein Feedback")) }
            }
        }
        .navigationTitle(t("Feedback inbox", "Feedback-Eingang"))
        .refreshable { await load(nil) }
        .task(id: allowed) {
            if allowed { await load(nil) }
            else { items = []; next = nil; loaded = false }
        }
    }
    private func load(_ cursor: String?) async {
        guard allowed, !loading else { return }
        loading = true
        failed = false
        defer { loading = false }
        do {
            let page = try await service.feedbackInbox(before: cursor)
            guard allowed, !Task.isCancelled else { return }
            items = cursor == nil ? page.items : items + page.items
            next = page.next
            loaded = true
        } catch { failed = true }
    }
}
