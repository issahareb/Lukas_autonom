// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import LukasKit
import SwiftUI
import UIKit

/// Lukas and a new person get to know each other. An answer opens the next question below it, there is no
/// button in between. Only the name is needed.
struct MeetView: View {
    @Environment(AppState.self) private var app
    @Environment(\.accessibilityReduceMotion) private var still
    @Environment(\.scenePhase) private var phase
    @State private var meeting: Meeting
    @State private var hasRestored = false
    @State private var leaving = false
    @State private var saveFailed = false
    @State private var firstTask = ""
    private let cloud: LukasCloud
    @State private var other: OtherAI?
    @State private var hasCopied = false
    @State private var isPromptBack = false
    let leave: () -> Void

    init(cloud: LukasCloud, name: String, leave: @escaping () -> Void) {
        _meeting = State(initialValue: Meeting(cloud: cloud, name: name))
        self.cloud = cloud
        self.leave = leave
    }

    var body: some View {
        VStack(spacing: 0) {
            top
            ScrollViewReader { page in
                ScrollView {
                    VStack(alignment: .leading, spacing: 14) {
                        ForEach(meeting.answered, id: \.self) { step in answer(step).transition(.opacity.combined(with: .offset(y: 26))) }
                        if meeting.step == .name, meeting.answered.isEmpty, !meeting.isBusy,
                           app.account?.productStudy?.name == ProductTest.setup.rawValue {
                            StudyChoice(cloud:cloud,setup:true)
                            if let arm = app.productArm(.setup) {
                                Group {
                                    if arm == "B" { quickStart }
                                    else { Color.clear.frame(height:1) }
                                }
                                .onAppear { app.productSignal(.setup,"exposed") }
                            }
                        }
                        now.padding(.top, meeting.answered.isEmpty ? 6 : 12)
                        Color.clear.frame(height: 1).id("end")
                    }
                    .frame(maxWidth: .infinity, alignment: .leading).padding(.horizontal, 24).padding(.bottom, 24)
                }
                .scrollDismissesKeyboard(.never)
                .onAppear {
                    guard !hasRestored, app.cloud === cloud, let account = app.account else { return }
                    if let draft = Keychain.setup(server: cloud.address.url.absoluteString, account: account.id)?.draft {
                        meeting.resume(draft)
                        Task { @MainActor in
                            await Task.yield()
                            page.scrollTo("end", anchor: .bottom)
                        }
                    }
                    hasRestored = true
                }
                .onChange(of: place) { withAnimation(movement) { page.scrollTo("end", anchor: .bottom) } }
            }
        }
        .background(Color.paper).foregroundStyle(.ink)
        .animation(movement, value: place)
        .onChange(of: face) { _, face in app.welcomeFace = face }
        .onChange(of: meeting.birthday) { _, text in if meeting.step == .birthday, text.count == 10, meeting.hasDate { meeting.next() } }
        .interactiveDismissDisabled()
        .onChange(of: meeting.step) { saveProgress() }
        .onChange(of: meeting.more.isEmpty) { _, empty in
            if empty && meeting.isBusy { saveProgress() }
        }
        .onChange(of: phase) { _, current in if current != .active { saveProgress() } }
        .onChange(of: meeting.isDone) { _, done in
            guard done, app.cloud === cloud else { return }
            leaving = true
            Keychain.clearSetup()
            leave()
        }
        .onDisappear { app.welcomeFace = nil }
        .sensoryFeedback(.selection, trigger: meeting.step)
        .sensoryFeedback(.success, trigger: meeting.taken)
    }

    private var movement: Animation { still ? .easeInOut(duration: 0.2) : .spring(duration: 0.55, bounce: 0.16) }
    /// Everything that changes what stands below.
    private func saveProgress() {
        guard hasRestored, !leaving, !meeting.isDone, app.cloud === cloud, !app.isSignedOut,
              let account = app.account else { return }
        saveFailed = !Keychain.saveSetup(.init(server: cloud.address.url.absoluteString,
                                              account: account.id, draft: meeting.draft))
    }

    @ViewBuilder private var quickStart: some View {
        if let chat = app.chat, chat.draft.isEmpty, chat.conversationId == nil, !chat.isBusy,
           chat.pending.isEmpty, !chat.isUploading, chat.waiting.isEmpty {
            VStack(alignment:.leading,spacing:10) {
                Text(t("What can I do for you first?", "Was soll ich zuerst für dich tun?")).font(.headline)
                TextField(t("Your first task", "Deine erste Aufgabe"),text:$firstTask,axis:.vertical)
                    .textFieldStyle(.roundedBorder).lineLimit(1...4).accessibilityIdentifier("study-first-task")
                Button(t("Continue in chat", "Im Chat weiter"),systemImage:"arrow.right") {
                    let text = firstTask.trimmingCharacters(in:.whitespacesAndNewlines)
                    guard app.cloud === cloud, app.chat === chat, chat.draft.isEmpty,
                          chat.conversationId == nil, !chat.isBusy, chat.pending.isEmpty, !text.isEmpty,
                          !leaving, app.productArm(.setup) == "B" else { return }
                    app.productSignal(.setup,"draftOpened")
                    chat.draft = text
                    app.tab = .chat
                    later()
                }
                .buttonStyle(.borderedProminent)
                .disabled(firstTask.trimmingCharacters(in:.whitespacesAndNewlines).isEmpty)
                Text(t("Review and send it yourself. Setup can wait.",
                       "Du prüfst und sendest selbst. Die Einrichtung kannst du später fortsetzen."))
                    .font(.footnote).foregroundStyle(.secondary)
                Divider()
            }
        }
    }

    private func later() {
        guard app.cloud === cloud, let account = app.account else { return }
        leaving = true
        Keychain.saveSetup(.init(server: cloud.address.url.absoluteString, account: account.id, draft: nil))
        leave()
    }

    private var place: String { "\(meeting.step) \(meeting.suggestions.count) \(meeting.isBusy) \(meeting.problem != nil) \(other?.id ?? "") \(hasCopied) \(meeting.taken) \(isPromptBack)" }

    private var face: FaceExpression {
        if meeting.problem != nil || meeting.isImpossibleDate { return .sad }
        if meeting.isBusy { return .curious }
        if !meeting.suggestions.isEmpty || meeting.taken > 0 { return .delighted }
        return meeting.answered.count % 2 == 0 ? .curious : .happy
    }

    private var top: some View {
        HStack(spacing: 5) {
            ForEach(meeting.path, id: \.self) { step in
                Capsule().fill(step == meeting.step || meeting.answered.contains(step) ? Color.glowText : .line).frame(width: step == meeting.step ? 26 : 9, height: 5)
            }
            Spacer()
            Button(t("Later", "Später"), action: later).font(.subheadline.weight(.medium)).buttonStyle(.plain).foregroundStyle(.muted)
                .frame(minWidth: 44, minHeight: 44).contentShape(.rect).disabled(meeting.isBusy).accessibilityIdentifier("meet-later")
        }
        .padding(.horizontal, 24).padding(.top, 8)
    }

    // MARK: What was said

    private func answer(_ step: Meeting.Step) -> some View {
        Button { other = nil; meeting.change(step) } label: {
            VStack(alignment: .leading, spacing: 1) {
                Text(short(step)).font(.caption.weight(.medium)).foregroundStyle(.muted)
                Text(said(step) ?? t("Skipped", "Übersprungen")).font(.body.weight(.semibold)).foregroundStyle(said(step) == nil ? Color.muted : .ink).lineLimit(2)
            }
            .frame(maxWidth: .infinity, alignment: .leading).contentShape(.rect)
        }
        .buttonStyle(.plain).accessibilityHint(t("Changes this answer", "Ändert diese Antwort"))
    }

    private func short(_ step: Meeting.Step) -> String {
        switch step {
        case .name: t("Name", "Name")
        case .birthday: t("Birthday", "Geburtstag")
        case .use: t("Lukas is for", "Lukas ist für")
        case .company: t("Company", "Unternehmen")
        case .website: t("Website", "Website")
        case .more: t("Also good to know", "Gut zu wissen")
        case .others: ""
        }
    }

    private func said(_ step: Meeting.Step) -> String? {
        let text = switch step {
        case .name: meeting.name
        case .birthday: meeting.birthday
        case .use: meeting.use == .company ? t("My company", "Mein Unternehmen") : t("Private use", "Privates")
        case .company: meeting.company
        case .website: meeting.website
        case .more: meeting.more
        case .others: ""
        }
        return text.isEmpty ? nil : text
    }

    // MARK: The question

    @ViewBuilder private var now: some View {
        VStack(alignment: .leading, spacing: 14) {
            VStack(alignment: .leading, spacing: 5) {
                Text(question).font(.title2.weight(.semibold)).fixedSize(horizontal: false, vertical: true).accessibilityAddTraits(.isHeader)
                if let hint { Text(hint).font(.subheadline).foregroundStyle(.muted).fixedSize(horizontal: false, vertical: true) }
            }
            .id(meeting.step).transition(still ? .opacity : .asymmetric(insertion: .opacity.combined(with: .offset(y: 34)), removal: .opacity))

            if !meeting.suggestions.isEmpty { understood } else {
                switch meeting.step {
                case .use: uses
                case .others: others
                default: line
                }
            }
            if meeting.isBusy && meeting.step != .use {
                HStack(spacing: 10) { ProgressView(); Text(meeting.step == .website ? t("I am reading your website …", "Ich lese deine Website …") : t("One moment …", "Einen Moment …")).foregroundStyle(.muted) }.font(.subheadline)
            }
            if saveFailed { note(t("This iPhone couldn't save your progress. Keep the app open to finish.", "Dein iPhone konnte den Zwischenstand nicht sichern. Lass die App zum Abschließen geöffnet.")) }
            if meeting.isImpossibleDate { note(t("That day does not exist. Please check it.", "Diesen Tag gibt es nicht. Sieh bitte noch einmal nach.")) }
            if isPromptBack { note(t("That is still the question. Send it to the other AI first, then copy its answer.", "Das ist noch die Frage. Schick sie erst der anderen KI und kopiere dann ihre Antwort.")) }
            if let problem = meeting.problem {
                note(problem is Meeting.NothingFound ? t("I found nothing about you in it. Copy the whole answer, one line per fact.", "Darin finde ich nichts über dich. Kopiere die ganze Antwort, eine Zeile je Angabe.") : SignInChoices.explain(problem))
            }
        }
    }

    private func note(_ text: String) -> some View { ProblemNote(text: text).transition(.opacity) }

    private var question: String {
        let first = meeting.name.split(separator: " ").first.map(String.init) ?? ""
        return switch meeting.step {
        case .name: t("What is your name?", "Wie heißt du?")
        case .birthday: t("Nice to meet you, \(first). When were you born?", "Freut mich, \(first). Wann bist du geboren?")
        case .use: t("What do you want me for?", "Wofür möchtest du mich nutzen?")
        case .company: t("What is your company called?", "Wie heißt dein Unternehmen?")
        case .website: t("Does it have a website?", "Hat es eine Website?")
        case .more: t("What else should I know about you?", "Was sollte ich noch über dich wissen?")
        case .others: meeting.taken > 0 ? t("I remember that. Is there another AI?", "Das merke ich mir. Gibt es noch eine KI?") : t("Have you used other AIs before?", "Hast du schon andere KIs benutzt?")
        }
    }

    private var hint: String? {
        guard meeting.suggestions.isEmpty else { return nil }
        return switch meeting.step {
        case .birthday: t("Optional. Your birthday is included in AI requests.", "Freiwillig. Dein Geburtstag wird bei KI-Anfragen mitgesendet.")
        case .website: t("I read it and show you what I understood.", "Ich lese sie und zeige dir, was ich verstanden habe.")
        case .more: t("Only if you like: what matters to you, or how you like your answers.", "Nur, wenn du magst: was dir wichtig ist oder wie du Antworten am liebsten hast.")
        case .others where meeting.taken == 0: t("Choose a service and paste only the information you want to share. The cloud processes the pasted text before you select memories.", "Füge nur Informationen ein, die du teilen willst. Die Cloud verarbeitet den eingefügten Text vor deiner Auswahl.")
        default: nil
        }
    }

    // MARK: Writing

    private var line: some View {
        VStack(alignment: .leading, spacing: 4) {
            LineField(text: text, placeholder: example, kind: kind, isActive: !meeting.isBusy) { meeting.next() }
                .padding(.horizontal, 20).frame(minHeight: 56).background(Color.sunken, in: .rect(cornerRadius: 28, style: .continuous))
                .accessibilityLabel(question).accessibilityIdentifier("meet-field")
            if meeting.step != .name { skip(t("Skip", "Überspringen")) }
        }
    }

    private func skip(_ title: String) -> some View {
        Button(title) { other = nil; meeting.skip() }.font(.subheadline.weight(.semibold)).buttonStyle(.plain).foregroundStyle(.glowText)
            .padding(.horizontal, 6).frame(minHeight: 44).contentShape(.rect).disabled(meeting.isBusy).accessibilityIdentifier("meet-skip")
    }

    private var text: Binding<String> {
        switch meeting.step {
        case .birthday: $meeting.birthday
        case .company: $meeting.company
        case .website: $meeting.website
        case .more: $meeting.more
        default: $meeting.name
        }
    }
    private var example: String {
        switch meeting.step {
        case .birthday: meeting.birthdayText.example(day: t("DD", "TT"), month: "MM", year: t("YYYY", "JJJJ"))
        case .company: t("Name of the company", "Name des Unternehmens")
        case .website: "example.com"
        case .more: t("I like short answers …", "Ich mag kurze Antworten …")
        default: t("Your name", "Dein Name")
        }
    }
    private var kind: LineField.Kind {
        switch meeting.step {
        case .birthday: .init(keyboard: .numberPad, capitals: .none)
        case .company: .init(content: .organizationName, capitals: .words)
        case .website: .init(keyboard: .URL, content: .URL, capitals: .none)
        case .more: .init(corrects: true)
        default: .init(content: .name, capitals: .words)
        }
    }

    // MARK: Tapping

    private var uses: some View {
        HStack(spacing: 12) {
            use(.private, "house", t("Private use", "Privat"))
            use(.company, "briefcase", t("My company", "Im Unternehmen"))
        }
    }
    private func use(_ use: LukasCloud.Introduction.Use, _ symbol: String, _ title: String) -> some View {
        tile(title, isChosen: meeting.use == use) { Image(systemName: symbol).font(.title2.weight(.medium)) } action: { meeting.choose(use) }.accessibilityIdentifier("use-\(use.rawValue)")
    }

    private func tile(_ title: String, isChosen: Bool, @ViewBuilder symbol: () -> some View, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            VStack(spacing: 10) {
                symbol().frame(width: 30, height: 30).accessibilityHidden(true)
                Text(title).font(.subheadline.weight(.semibold)).multilineTextAlignment(.center).minimumScaleFactor(0.8)
            }
            .padding(10).frame(maxWidth: .infinity, minHeight: 96)
            .background(isChosen ? Color.glowSoft : .sunken, in: .rect(cornerRadius: 26, style: .continuous))
            .overlay { RoundedRectangle(cornerRadius: 26, style: .continuous).strokeBorder(isChosen ? Color.glowText : .clear, lineWidth: 1.5) }
            .contentShape(.rect)
        }
        .buttonStyle(.plain).accessibilityAddTraits(isChosen ? .isSelected : [])
    }

    // MARK: Other AIs

    private var others: some View {
        VStack(alignment: .leading, spacing: 14) {
            LazyVGrid(columns: [GridItem(.flexible(), spacing: 12), GridItem(.flexible())], spacing: 12) {
                ForEach(OtherAI.all) { one in
                    tile(one.name ?? t("Another one", "Eine andere"), isChosen: other == one) {
                        if one.name == nil { Image(systemName: "ellipsis").font(.title2.weight(.semibold)) } else { Image(one.id).resizable().scaledToFit() }
                    } action: { (other, hasCopied, isPromptBack) = (one, false, false) }
                    .accessibilityIdentifier("ai-\(one.id)")
                }
            }
            .disabled(meeting.isBusy)
            if let other { bridge(other).id(other.id).transition(.opacity.combined(with: .offset(y: 24))) }
            Button { meeting.next() } label: { Text(meeting.taken > 0 ? t("Let's go", "Los geht's") : t("No, let's go", "Nein, los geht's")) }
                .buttonStyle(ActionButton(wide: true, color: other == nil || meeting.taken > 0 ? .onAction : .ink, surface: other == nil || meeting.taken > 0 ? .action : .sunken))
                .disabled(meeting.isBusy).accessibilityIdentifier("meet-start")
        }
    }

    /// Copy the question, ask the other AI, bring its answer back.
    private func bridge(_ other: OtherAI) -> some View {
        let name = other.name ?? t("your AI", "deiner KI"), prompt = other.prompt(german: AppLanguage.code == "de")
        return VStack(alignment: .leading, spacing: 14) {
            step(1, t("Copy this question and send it to \(name).", "Kopiere diese Frage und schick sie \(name).")) {
                Text(prompt).font(.caption).foregroundStyle(.muted).lineLimit(4).frame(maxWidth: .infinity, alignment: .leading)
                HStack(spacing: 8) {
                    Button { UIPasteboard.general.string = prompt; hasCopied = true } label: {
                        Label(hasCopied ? t("Copied", "Kopiert") : t("Copy", "Kopieren"), systemImage: hasCopied ? "checkmark" : "doc.on.doc").contentTransition(.symbolEffect(.replace))
                    }
                    .buttonStyle(.action).accessibilityIdentifier("copy-prompt")
                    if let page = other.page, hasCopied { Link(destination: page) { Text(t("Open", "Öffnen")) }.buttonStyle(.quiet).transition(.opacity.combined(with: .scale(scale: 0.9))) }
                }
            }
            step(2, t("Copy the answer and paste it here.", "Kopiere die Antwort und füge sie hier ein.")) {
                #if DEBUG
                if let sample = UserDefaults.standard.string(forKey: "LukasPaste") {
                    Button("Paste") { take(sample.replacing("|", with: "\n")) }.buttonStyle(.action).accessibilityIdentifier("paste-answer")
                } else { paste }
                #else
                paste
                #endif
                Text(t("You see everything first and decide what I keep.", "Du siehst erst alles und entscheidest, was ich behalte.")).font(.caption).foregroundStyle(.muted)
            }
        }
        .padding(18).cardSurface(22)
    }

    /// The button of the system: with it iOS does not ask whether this app may read the clipboard.
    private var paste: some View {
        PasteButton(payloadType: String.self) { texts in Task { @MainActor in take(texts.joined(separator: "\n")) } }
            .buttonBorderShape(.capsule).tint(.action).disabled(meeting.isBusy)
    }

    private func take(_ text: String) {
        isPromptBack = OtherAI.isPrompt(text)
        if !isPromptBack { meeting.take(text) }
    }

    private func step(_ number: Int, _ text: String, @ViewBuilder content: () -> some View) -> some View {
        HStack(alignment: .top, spacing: 12) {
            Text("\(number)").font(.footnote.weight(.bold)).monospacedDigit().foregroundStyle(.glowText).frame(width: 26, height: 26).background(Color.glowSoft, in: .circle).accessibilityHidden(true)
            VStack(alignment: .leading, spacing: 10) {
                Text(text).font(.subheadline.weight(.semibold)).padding(.top, 3)
                content()
            }
        }
    }

    // MARK: What he understood

    private var understood: some View {
        let kept = meeting.suggestions.count(where: \.isKept)
        return VStack(alignment: .leading, spacing: 12) {
            Text(t("This is what I understood. Tap whatever is wrong.", "Das habe ich verstanden. Tippe an, was nicht stimmt.")).font(.subheadline).foregroundStyle(.muted)
            LazyVStack(spacing: 0) {
                ForEach(meeting.suggestions) { one in
                    Button { withAnimation(.snappy(duration: 0.2)) { meeting.toggle(one.id) } } label: {
                        HStack(alignment: .firstTextBaseline, spacing: 12) {
                            Image(systemName: one.isKept ? "checkmark.circle.fill" : "circle").foregroundStyle(one.isKept ? Color.glowText : .muted).contentTransition(.symbolEffect(.replace))
                            Text(one.text).font(.subheadline).strikethrough(!one.isKept).foregroundStyle(one.isKept ? Color.ink : .muted).multilineTextAlignment(.leading).frame(maxWidth: .infinity, alignment: .leading)
                        }
                        .padding(.vertical, 11).contentShape(.rect)
                    }
                    .buttonStyle(.plain).accessibilityAddTraits(one.isKept ? .isSelected : []).accessibilityIdentifier("fact-\(one.id)")
                    if one.id != meeting.suggestions.last?.id { Divider().overlay(Color.line) }
                }
            }
            .padding(.horizontal, 16).padding(.vertical, 4).cardSurface()
            Button { other = nil; meeting.keep() } label: {
                Text(kept == 0 ? t("Keep nothing", "Nichts davon merken") : kept == 1 ? t("Remember this", "Das merken") : t("Remember these \(kept)", "Diese \(kept) merken")).contentTransition(.numericText())
            }
            .buttonStyle(.actionWide).disabled(meeting.isBusy).accessibilityIdentifier("keep-facts")
        }
    }
}
