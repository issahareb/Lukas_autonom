// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import LukasKit
import SwiftUI

/// After Lukas was useful he asks once whether he may write. Both answers weigh the same, and the
/// card can simply be closed.
struct NewsCard: View {
    @Environment(AppState.self) private var app
    let question: LukasCloud.News.Question
    @Environment(\.scenePhase) private var phase
    @State private var isBusy = false
    @State private var problem: String?

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            HStack(spacing: 14) {
                HeadView(expression: isAsked ? .delighted : .happy, plays: false).frame(width: 58, height: 58).accessibilityHidden(true)
                Text(isAsked ? t("Almost there", "Fast geschafft") : question.title).font(.headline).fixedSize(horizontal: false, vertical: true).frame(maxWidth: .infinity, alignment: .leading).accessibilityAddTraits(.isHeader)
                Button { app.closeNewsCard() } label: { Image(systemName: "xmark").font(.footnote.weight(.bold)).foregroundStyle(.muted).frame(width: 44, height: 44) }
                    .buttonStyle(.plain).padding(.trailing, -12).frame(maxHeight: .infinity, alignment: .top).accessibilityLabel(t("Close", "Schließen")).accessibilityIdentifier("news-close")
            }
            .fixedSize(horizontal: false, vertical: true)
            Text(isAsked ? t("I have sent you an e-mail to \(app.letters?.email ?? ""). Tap the link in it, then it counts.", "Ich habe dir eine E-Mail an \(app.letters?.email ?? "") geschickt. Tippe dort auf den Link, dann gilt es.") : question.text)
                .font(.subheadline).foregroundStyle(.muted).contentTransition(.opacity)
            if let problem { Text(problem).font(.footnote).foregroundStyle(.bad) }
            if !isAsked {
                HStack(spacing: 10) {
                    Button(question.no) { answer(.no) }.buttonStyle(.quietWide).accessibilityIdentifier("news-no")
                    Button(question.yes) { answer(.yes) }.buttonStyle(.actionWide).accessibilityIdentifier("news-yes")
                }
                .disabled(isBusy)
            }
        }
        .padding(18).cardSurface().animation(.smooth, value: isAsked)
        .sensoryFeedback(.success, trigger: isAsked)
        // Back from the mailbox.
        .onChange(of: phase) { _, now in if now == .active, isAsked { Task { await app.readNews() } } }
        .accessibilityElement(children: .contain).accessibilityIdentifier("news-card")
    }

    private var isAsked: Bool { app.letters?.state == .waiting }

    private func answer(_ answer: LukasCloud.News.Answer) {
        (isBusy, problem) = (true, nil)
        Task {
            defer { isBusy = false }
            do { try await app.answer(news: answer) } catch { problem = SignInChoices.explain(error) }
        }
    }
}

/// The same question in the settings, where it can be changed at any time.
struct NewsSection: View {
    @Environment(AppState.self) private var app
    @State private var isBusy = false
    @State private var problem: String?

    var body: some View {
        if let letters = app.letters, letters.possible {
            Section {
                Toggle(t("Ideas and news by e-mail", "Ideen und Neuigkeiten per E-Mail"), isOn: Binding(get: { letters.state != .off }, set: { set($0 ? .yes : .no) }))
                    .disabled(isBusy).accessibilityIdentifier("news-switch")
                if letters.state == .waiting { Button(t("Send the e-mail again", "E-Mail noch einmal senden")) { set(.yes) }.disabled(isBusy) }
                if let problem { ProblemNote(text: problem).listRowInsets(EdgeInsets()) }
            } footer: {
                Text(letters.state == .waiting ? t("Please confirm it in your mailbox \(letters.email ?? ""). Nothing is sent before that.", "Bitte bestätige es in deinem Postfach \(letters.email ?? ""). Vorher wird nichts verschickt.") : letters.question?.text ?? "")
            }
        }
    }

    private func set(_ answer: LukasCloud.News.Answer) {
        (isBusy, problem) = (true, nil)
        Task {
            defer { isBusy = false }
            do { try await app.answer(news: answer) } catch { problem = SignInChoices.explain(error) }
        }
    }
}

/// For the owner: the letters to everybody who said yes twice.
struct NewsMailsView: View {
    @Environment(AppState.self) private var app
    @State private var all: LukasCloud.NewsMails?
    @State private var problem: String?

    var body: some View {
        Form {
            if let problem { Section { ProblemNote(text: problem) }.plainRow() }
            if let all {
                Section {
                    NavigationLink(t("Write an e-mail", "E-Mail schreiben")) { NewsMailView(mail: nil, readers: all.readers) }.accessibilityIdentifier("write-news")
                } footer: {
                    Text(all.readers == 1 ? t("1 person has said yes and confirmed it.", "1 Person hat zugestimmt und es bestätigt.") : t("\(all.readers) people have said yes and confirmed it.", "\(all.readers) Personen haben zugestimmt und es bestätigt."))
                }
                .listRowBackground(Color.sunken)
                if !all.mails.isEmpty {
                    Section(t("So far", "Bisher")) {
                        ForEach(all.mails) { mail in
                            NavigationLink { NewsMailView(mail: mail, readers: all.readers) } label: {
                                VStack(alignment: .leading, spacing: 2) {
                                    Text(mail.subject).fontWeight(.medium).lineLimit(2)
                                    Text(state(mail)).font(.footnote).foregroundStyle(.muted)
                                }
                            }
                        }
                    }
                    .listRowBackground(Color.sunken)
                }
            } else if problem == nil { ProgressView().frame(maxWidth: .infinity).listRowBackground(Color.clear) }
        }
        .scrollContentBackground(.hidden).background(Color.paper).foregroundStyle(.ink).solidTopEdge().floatingBottom {}
        .navigationTitle(t("E-mails to everybody", "E-Mails an alle")).navigationBarTitleDisplayMode(.inline)
        // Also when one comes back from writing.
        .onAppear { Task { await load() } }
        .refreshable { await load() }
    }

    private func state(_ mail: LukasCloud.NewsMail) -> String {
        switch mail.state {
        case .draft: t("Draft", "Entwurf")
        case .sending: t("On its way, \(mail.reached) sent", "Unterwegs, \(mail.reached) verschickt")
        case .sent: t("Sent to \(mail.reached)", "An \(mail.reached) verschickt")
        }
    }
    private func load() async {
        guard let cloud = app.cloud else { return }
        do { (all, problem) = (try await cloud.newsMails(), nil) } catch is CancellationError {} catch { problem = SignInChoices.explain(error) }
    }
}

/// One letter. First it goes to the owner, then to everybody.
private struct NewsMailView: View {
    @Environment(AppState.self) private var app
    @Environment(\.dismiss) private var dismiss
    @State var mail: LukasCloud.NewsMail?
    let readers: Int
    @State private var draft = LukasCloud.NewsDraft()
    @State private var problem: String?
    @State private var isBusy = false
    @State private var asksToSend = false

    var body: some View {
        Form {
            if let problem { Section { ProblemNote(text: problem) }.plainRow() }
            Group {
                Section(t("German", "Deutsch")) { fields($draft.subject, $draft.text, "news") }
                Section { fields($draft.subjectEn, $draft.textEn, "news-en") } header: { Text(t("English, if you like", "Englisch, wenn du magst")) } footer: {
                    Text(t("Whoever uses the app in English gets this version. Without it, everybody gets the German one. The way to unsubscribe and your imprint are added on their own.",
                           "Wer die App auf Englisch nutzt, bekommt diese Fassung. Ohne sie bekommen alle die deutsche. Abmeldelink und Impressum kommen von selbst dazu."))
                }
            }
            .disabled(!isDraft).listRowBackground(Color.sunken)
            if isDraft {
                Section {
                    Button(t("Send me a test", "Test an mich senden")) { work { try await test() } }.disabled(!draft.isComplete).accessibilityIdentifier("news-test")
                    Button(t("Send to everybody", "An alle senden")) { asksToSend = true }.disabled(!isTested || readers == 0).accessibilityIdentifier("news-send")
                        .confirmationDialog(readers == 1 ? t("Send to 1 person?", "An 1 Person senden?") : t("Send to \(readers) people?", "An \(readers) Personen senden?"), isPresented: $asksToSend, titleVisibility: .visible) {
                            Button(t("Send now", "Jetzt senden")) { work { try await send() } }.accessibilityIdentifier("news-send-now")
                        } message: { Text(t("An e-mail cannot be called back.", "Eine E-Mail lässt sich nicht zurückholen.")) }
                    if let mail { Button(t("Delete draft", "Entwurf löschen"), role: .destructive) { work { try await app.cloud?.delete(newsMail: mail.id); dismiss() } } }
                } footer: {
                    Text(isTested ? t("You have the test in your mailbox. Read it there first.", "Der Test liegt in deinem Postfach. Lies ihn dort zuerst.") : t("It can go out after you have sent it to yourself.", "Sie kann raus, sobald du sie dir selbst geschickt hast."))
                }
                .disabled(isBusy).listRowBackground(Color.sunken)
            }
        }
        .scrollContentBackground(.hidden).background(Color.paper).foregroundStyle(.ink).solidTopEdge().floatingBottom {}
        .navigationTitle(t("E-mail", "E-Mail")).navigationBarTitleDisplayMode(.inline)
        .scrollDismissesKeyboard(.interactively)
        .onAppear { if let mail, draft == .init() { draft = mail.draft } }
        .sensoryFeedback(.success, trigger: isTested) { _, now in now }
    }

    private var isDraft: Bool { mail?.state ?? .draft == .draft }
    /// What was changed since has to be read again.
    private var isTested: Bool { mail?.tested == true && mail?.draft == draft }

    @ViewBuilder private func fields(_ subject: Binding<String>, _ text: Binding<String>, _ name: String) -> some View {
        TextField(t("Subject", "Betreff"), text: subject).accessibilityIdentifier(name + "-subject")
        TextField(t("Text", "Text"), text: text, axis: .vertical).lineLimit(5...20).accessibilityIdentifier(name + "-text")
    }

    private func test() async throws {
        guard let cloud = app.cloud else { return }
        var saved = try await cloud.save(news: draft, as: mail?.id)
        // The server tidies the lines. The page shows what will really go out.
        (mail, draft) = (saved, saved.draft)
        try await cloud.test(newsMail: saved.id)
        saved.tested = true
        mail = saved
    }
    private func send() async throws {
        guard let mail else { return }
        try await app.cloud?.send(newsMail: mail.id)
        dismiss()
    }
    private func work(_ job: @escaping @MainActor () async throws -> Void) {
        (isBusy, problem) = (true, nil)
        Task {
            defer { isBusy = false }
            do { try await job() } catch { problem = SignInChoices.explain(error) }
        }
    }
}
