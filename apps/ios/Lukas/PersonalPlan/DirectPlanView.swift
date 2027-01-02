// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import PhotosUI
import SwiftUI

/// This chat belongs to the device. It can open before any Lukas sign-in.
struct DirectPlanView: View {
    @Bindable var plan: DirectPlan
    @Environment(AppState.self) private var app
    @Environment(\.scenePhase) private var phase
    @Environment(\.dismiss) private var dismiss
    @Environment(\.accessibilityReduceMotion) private var still
    @AppStorage("directPlan.didExplainUsage") private var welcomed = false
    @State private var welcome = false
    @State private var path: [Panel] = []
    @State private var confirmation: Action?
    @State private var draft: String
    @State private var note = ""
    @State private var noteFailed = false
    @State private var useMemory = false
    @State private var allowAgents = false
    @State private var allowBackground = false
    @State private var selection: PhotosPickerItem?
    @State private var photo: AnalysisPhoto?
    @State private var photoFailed = false
    @FocusState private var typing: Bool

    private enum Panel: Hashable { case options, memory, usage }
    private enum Action: Equatable { case disconnect, clear, remove(UUID) }

    init(plan: DirectPlan, draft: String) {
        self.plan = plan
        _draft = State(initialValue: draft)
    }

    private var visible: Bool { phase == .active && !app.isLocked }
    private var occupied: Bool { plan.running || plan.busy }
    private var canSend: Bool {
        visible && !occupied && plan.identity?.models.contains(plan.model) == true &&
        selection == nil && !photoFailed && !draft.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
    }

    var body: some View {
        NavigationStack(path: $path) {
            Group {
                if let identity = plan.identity { conversation(identity) }
                else { signIn }
            }
            .background(Color.paper).foregroundStyle(.ink)
            .navigationTitle(t("ChatGPT plan", "ChatGPT-Abo"))
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button(plan.mayContinue ? t("Keep working", "Weiterarbeiten") : t("Done", "Fertig")) { dismiss() }
                        .disabled(plan.running && !plan.mayContinue)
                }
                if plan.identity != nil {
                    ToolbarItem(placement: .primaryAction) { menu }
                }
            }
            .navigationDestination(for: Panel.self) { panel in
                switch panel {
                case .options: options
                case .memory: memories
                case .usage: measurements
                }
            }
        }
        .interactiveDismissDisabled(plan.running && !plan.mayContinue)
        .presentationDetents([.large]).presentationBackground(Color.paper)
        .tint(.glowText)
        .privacySensitive()
        .opacity(visible ? 1 : 0)
        .allowsHitTesting(visible).accessibilityHidden(!visible)
        .onChange(of: visible) {
            if !visible {
                typing = false
                confirmation = nil
                resetPermissions()
            }
        }
        .onChange(of: plan.identity?.session, initial: true) { previous, current in
            if previous != nil && previous != current { resetLocalState() }
            if current != nil && !welcomed { welcome = true }
        }
        .onChange(of: plan.model) { resetPermissions() }
        .onChange(of: plan.memories.map(\.id)) { useMemory = false }
        .task(id: selection) {
            guard let item = selection else { return }
            let image = try? await item.loadTransferable(type: AnalysisPhoto.self)
            guard !Task.isCancelled, selection == item else { return }
            photo = image
            photoFailed = image == nil
            selection = nil
            resetPermissions()
        }
        .alert(t("You’re using your ChatGPT plan", "Du nutzt dein ChatGPT-Abo"), isPresented: $welcome) {
            Button(t("Got it", "Verstanden")) { welcomed = true }
        } message: {
            Text(t("Requests here use your ChatGPT allowance or permitted credits. Manage your limits in ChatGPT settings.",
                   "Anfragen hier nutzen dein ChatGPT-Kontingent oder freigegebene Credits. Deine Limits verwaltest du in den ChatGPT-Einstellungen."))
        }
        .confirmationDialog(t("Confirm deletion", "Löschen bestätigen"), isPresented: Binding(
            get: { confirmation != nil }, set: { if !$0 { confirmation = nil } }
        ), titleVisibility: .visible, presenting: confirmation) { action in
            Button(action == .disconnect ? t("Disconnect and erase", "Trennen und löschen") : t("Delete", "Löschen"),
                   role: .destructive) { confirm(action) }
            Button(t("Cancel", "Abbrechen"), role: .cancel) {}
        } message: { action in
            switch action {
            case .disconnect:
                Text(t("Disconnect ChatGPT and erase this chat and all its local memories from the iPhone?",
                       "ChatGPT trennen und diesen Chat mit allen lokalen Erinnerungen vom iPhone löschen?"))
            case .clear:
                Text(t("Delete this chat? Your saved memories will stay.", "Diesen Chat löschen? Deine gespeicherten Erinnerungen bleiben erhalten."))
            case .remove:
                Text(t("Delete this local memory?", "Diese lokale Erinnerung löschen?"))
            }
        }
    }

    private var signIn: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 22) {
                RowSymbol(name: "iphone")
                Text(t("Chat directly from your iPhone", "Direkt vom iPhone chatten"))
                    .font(.largeTitle.bold()).accessibilityAddTraits(.isHeader)
                Text(t("Connect your own ChatGPT account. You can use this chat without a paid Lukas subscription.",
                       "Verbinde dein ChatGPT-Konto. Dieser Chat funktioniert auch ohne kostenpflichtiges Lukas-Abo."))
                VStack(alignment: .leading, spacing: 16) {
                    explanation("arrow.up.right", historyNote)
                    explanation("gauge.with.dots.needle.50percent", t("Your ChatGPT limits and any credits you allow apply. No automatic switch to API billing.",
                                                                       "Deine ChatGPT-Limits und freigegebene Credits gelten. Kein automatischer Wechsel zur API-Abrechnung."))
                    explanation("clock", executionNote)
                }.padding(16).cardSurface(22)
                notice
                Button { if visible && !occupied { plan.connect() } } label: {
                    HStack(spacing: 10) {
                        if occupied { ProgressView() }
                        else { Image("ChatGPT").renderingMode(.template).resizable().scaledToFit().frame(width: 22, height: 22) }
                        Text(t("Continue with ChatGPT", "Mit ChatGPT fortfahren"))
                    }
                }
                .buttonStyle(.actionWide).disabled(occupied)
                .accessibilityIdentifier("direct-plan-login")
                HStack {
                    Link(t("Lukas privacy", "Lukas-Datenschutz"), destination: Links.privacy)
                    Spacer()
                    Link(t("OpenAI privacy", "OpenAI-Datenschutz"), destination: URL(string: "https://openai.com/policies/privacy-policy/")!)
                }.font(.footnote.weight(.medium))
                usageLink.font(.footnote.weight(.medium))
            }
            .padding(22)
        }
    }

    private func explanation(_ icon: String, _ text: String) -> some View {
        Label { Text(text).font(.subheadline) } icon: { Image(systemName: icon).foregroundStyle(.glowText) }
    }

    private var executionNote: String {
        t("Allow Lukas to continue this task after switching apps. iOS determines how much time is available and can stop the task. Force-quitting ends it.",
          "Mit deiner Freigabe kann Lukas nach einem App-Wechsel weiterarbeiten. iOS bestimmt die verfügbare Zeit und kann den Auftrag stoppen. Erzwungenes Beenden bricht ihn ab.")
    }

    private var historyNote: String {
        t("Lukas saves this chat only on your iPhone. Each time you send, the latest messages go directly to OpenAI with your new text. A photo is sent only for the task you attach it to.",
          "Lukas speichert diesen Chat nur auf deinem iPhone. Beim Senden gehen die letzten Nachrichten zusammen mit dem neuen Text direkt an OpenAI. Ein Foto wird nur für den Auftrag übermittelt, dem du es hinzufügst.")
    }

    private var menu: some View {
        Menu {
            Button { path.append(.memory) } label: { Label(t("Local memories", "Lokale Erinnerungen"), systemImage: "brain") }
            Button { path.append(.usage) } label: { Label(t("Measurements", "Messwerte"), systemImage: "chart.bar") }
            Divider()
            Button(role: .destructive) { confirmation = .clear } label: {
                Label(t("Delete chat", "Chat löschen"), systemImage: "trash")
            }.disabled(occupied || plan.messages.isEmpty)
            Button(role: .destructive) { confirmation = .disconnect } label: {
                Label(t("Disconnect and erase", "Trennen und löschen"), systemImage: "person.crop.circle.badge.minus")
            }.disabled(occupied)
        } label: { Image(systemName: "ellipsis.circle").accessibilityLabel(t("Chat options", "Chatoptionen")) }
    }

    private func conversation(_ identity: DirectPlanIdentity) -> some View {
        VStack(spacing: 0) {
            HStack(spacing: 12) {
                VStack(alignment: .leading, spacing: 2) {
                    Text(t("Using ChatGPT plan", "Mit ChatGPT-Abo")).font(.subheadline.bold())
                    Text(identity.account).lineLimit(1).truncationMode(.middle).font(.caption).foregroundStyle(.muted)
                }
                Spacer(minLength: 0)
                Picker(t("Model", "Modell"), selection: $plan.model) {
                    ForEach(identity.models, id: \.self) { Text($0).tag($0) }
                }.pickerStyle(.menu).disabled(occupied).accessibilityIdentifier("direct-plan-model")
            }
            .padding(.horizontal, 18).padding(.bottom, 10)
            Divider()
            ScrollViewReader { reader in
                ScrollView {
                    LazyVStack(alignment: .leading, spacing: 16) {
                        if plan.messages.isEmpty && !plan.running {
                            Text(t("What would you like to work on?", "Woran möchtest du arbeiten?")).font(.title2.bold())
                            Text(t("This chat goes straight to OpenAI. Ask about a photo, calculate a result or compare ideas. Use options to include saved notes or independent analyses.",
                                   "Dieser Chat geht direkt an OpenAI. Frag nach einem Foto, lass etwas berechnen oder vergleiche Ideen. Unter Optionen kannst du gespeicherte Notizen oder unabhängige Analysen einbeziehen."))
                                .font(.subheadline).foregroundStyle(.muted)
                        }
                        ForEach(plan.messages, id: \.id) { message in
                            if message.user {
                                Text(message.text).textSelection(.enabled).padding(14)
                                    .background(Color.glowSoft, in: .rect(cornerRadius: 19))
                                    .frame(maxWidth: .infinity, alignment: .trailing).padding(.leading, 24)
                            } else {
                                Text(message.text).textSelection(.enabled).lineSpacing(3)
                                    .frame(maxWidth: .infinity, alignment: .leading)
                            }
                        }
                        notice
                        Color.clear.frame(height: 1).id("end")
                    }.padding(18)
                }
                .scrollDismissesKeyboard(.interactively)
                .onChange(of: plan.messages.last?.id, initial: true) { _, last in
                    guard last != nil else { return }
                    withAnimation(still ? nil : .easeOut(duration: 0.18)) { reader.scrollTo("end", anchor: .bottom) }
                }
                .onChange(of: plan.notice) { if plan.notice != nil { reader.scrollTo("end", anchor: .bottom) } }
            }
            composer
        }
    }

    @ViewBuilder private var notice: some View {
        if let message = plan.notice, !message.isEmpty {
            Label(message, systemImage: "info.circle").font(.subheadline).foregroundStyle(.warn)
                .padding(12).background(Color.warnSoft, in: .rect(cornerRadius: 16))
        }
    }

    private var composer: some View {
        VStack(spacing: 10) {
            Divider()
            if occupied {
                HStack(spacing: 12) {
                    ProgressView()
                    Text(plan.progress ?? t("Working…", "In Arbeit …")).font(.subheadline).lineLimit(3)
                    Spacer()
                    if plan.running {
                        Button(t("Stop", "Stoppen"), role: .destructive) { plan.stop() }
                            .accessibilityIdentifier("direct-plan-stop")
                    }
                }
            } else {
                photoPreview
                HStack(alignment: .bottom, spacing: 8) {
                    PhotosPicker(selection: Binding(get: { selection }, set: { item in
                        guard let item else { return }
                        clearPhoto()
                        selection = item
                    }), matching: .images, preferredItemEncoding: .current) {
                        Image(systemName: "photo").font(.title3).frame(width: 44, height: 44)
                            .accessibilityLabel(t("Choose a photo for analysis", "Foto zur Analyse auswählen"))
                    }.accessibilityIdentifier("direct-plan-photo")
                    TextField(t("Message", "Nachricht"), text: $draft, axis: .vertical)
                        .lineLimit(1...5).focused($typing).padding(.vertical, 11)
                        .accessibilityIdentifier("direct-plan-draft")
                    Button { send() } label: {
                        Image(systemName: "arrow.up").font(.headline.weight(.bold)).frame(width: 44, height: 44)
                            .foregroundStyle(Color.onAction).background(Color.action, in: .circle)
                            .opacity(canSend ? 1 : 0.35)
                    }
                    .disabled(!canSend).accessibilityLabel(t("Send with ChatGPT plan", "Mit ChatGPT-Abo senden"))
                    .accessibilityIdentifier("direct-plan-send")
                }
                .padding(6).cardSurface(26)
            }
            HStack {
                if !occupied {
                    Button { typing = false; path.append(.options) } label: {
                        Label(optionSummary, systemImage: "slider.horizontal.3")
                    }.accessibilityIdentifier("direct-plan-options")
                }
                Spacer()
                usageLink
            }.font(.footnote.weight(.medium))
        }.padding(.horizontal, 14).padding(.bottom, 8).background(Color.paper)
    }

    @ViewBuilder private var photoPreview: some View {
        if photo != nil || selection != nil || photoFailed {
            HStack(spacing: 12) {
                if let photo {
                    Image(decorative: photo.preview, scale: 1).resizable().scaledToFit().frame(width: 56, height: 56)
                        .clipShape(.rect(cornerRadius: 10))
                    Text(t("Analysis only. The resized photo goes to OpenAI when you send.",
                           "Nur zur Analyse. Das verkleinerte Foto geht beim Senden an OpenAI."))
                } else if photoFailed {
                    Text(t("Choose a different photo or remove it.", "Wähle ein anderes Foto oder entferne es.")).foregroundStyle(.warn)
                } else { ProgressView(t("Preparing photo", "Foto wird vorbereitet")) }
                Spacer(minLength: 0)
                Button { clearPhoto() } label: { Image(systemName: "xmark.circle.fill").font(.title3).frame(width: 44, height: 44) }
                    .accessibilityLabel(t("Remove photo", "Foto entfernen"))
            }.font(.footnote)
        }
    }

    private var optionSummary: String {
        var choices: [String] = []
        if useMemory { choices.append(t("Memory", "Gedächtnis")) }
        if allowAgents { choices.append(t("Agents", "Agenten")) }
        if allowBackground { choices.append(t("Background", "Hintergrund")) }
        return choices.isEmpty ? t("Options", "Optionen") : choices.joined(separator: " · ")
    }

    private var options: some View {
        Form {
            Section {
                Toggle(t("Use local memories", "Lokale Erinnerungen nutzen"), isOn: $useMemory)
                    .disabled(plan.memories.isEmpty)
                NavigationLink(value: Panel.memory) {
                    LabeledContent(t("Manage memories", "Erinnerungen verwalten"), value: plan.memories.count.formatted())
                }
            } header: { Text(t("For this request only", "Nur für diese Anfrage")) }
            footer: {
                Text(t("Saved notes can go to OpenAI when enabled. Replies may quote them in the chat.",
                       "Wenn du das erlaubst, können gespeicherte Notizen an OpenAI gehen und in Antworten auftauchen."))
            }
            Section {
                Toggle(t("Allow subagents", "Unteragenten erlauben"), isOn: $allowAgents)
            } footer: {
                Text(t("Independent analyses can use additional model calls and more of your allowance. These agents can only read.",
                       "Unabhängige Analysen können zusätzliche Modellaufrufe und mehr Kontingent verbrauchen. Diese Agenten können nur lesen."))
            }
            Section {
                Toggle(t("Continue after switching apps", "Nach App-Wechsel weiterarbeiten"), isOn: $allowBackground)
            } footer: { Text(executionNote) }
            Section(t("Chat history", "Chatverlauf")) { Text(historyNote).font(.footnote).foregroundStyle(.muted) }
        }
        .disabled(occupied)
        .navigationTitle(t("Next request", "Nächste Anfrage"))
        .navigationBarTitleDisplayMode(.inline)
    }

    private var memories: some View {
        Form {
            Section {
                TextField(t("Add a memory", "Erinnerung hinzufügen"), text: $note, axis: .vertical)
                    .lineLimit(2...5).onChange(of: note) { noteFailed = false }
                Button(t("Save on this iPhone", "Auf diesem iPhone speichern")) {
                    if plan.remember(note) { note = ""; noteFailed = false }
                    else { noteFailed = true }
                }.disabled(note.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
                if noteFailed {
                    Text(t("Could not save this note.", "Die Notiz ließ sich nicht speichern.")).foregroundStyle(.warn)
                }
            } footer: {
                Text(t("These are your own notes for this chat. Select them under Options for each request.",
                       "Das sind deine eigenen Notizen für diesen Chat. Du kannst sie pro Anfrage unter Optionen freigeben."))
            }
            Section(t("Saved memories", "Gespeicherte Erinnerungen")) {
                if plan.memories.isEmpty { Text(t("No saved memories", "Keine gespeicherten Erinnerungen")).foregroundStyle(.muted) }
                ForEach(plan.memories, id: \.id) { memory in
                    HStack {
                        Text(memory.text).textSelection(.enabled)
                        Spacer()
                        Button(role: .destructive) { confirmation = .remove(memory.id) } label: {
                            Image(systemName: "trash").frame(width: 44, height: 44)
                        }.buttonStyle(.borderless).accessibilityLabel(t("Remove memory", "Erinnerung löschen"))
                    }
                }
            }
        }
        .disabled(occupied)
        .navigationTitle(t("Local memories", "Lokale Erinnerungen"))
        .navigationBarTitleDisplayMode(.inline)
    }

    private var measurements: some View {
        let usage = plan.usage
        return Form {
            Section {
                LabeledContent(t("Duration", "Dauer"), value: usage.seconds.formatted(.number.precision(.fractionLength(2))) + " s")
                LabeledContent(t("Steps", "Schritte"), value: usage.steps.formatted())
                LabeledContent(t("Subagents", "Unteragenten"), value: usage.subagents.formatted())
                LabeledContent(t("Model calls", "Modellaufrufe"), value: usage.calls.formatted())
                LabeledContent(t("Input tokens", "Eingabetokens"), value: usage.inputTokens.formatted())
                LabeledContent(t("Output tokens", "Ausgabetokens"), value: usage.outputTokens.formatted())
                LabeledContent(t("Calls without token counts", "Aufrufe ohne Tokenwerte"), value: usage.unmeasured.formatted())
            } footer: {
                Text(t("Only the latest task is shown. Token counts alone cannot tell you what percentage of your plan was used. Review your usage and limits in ChatGPT.",
                       "Hier siehst du den letzten Auftrag. Tokenwerte allein zeigen nicht, wie viel Prozent deines Abos verbraucht wurden. Verbrauch und Limits siehst du in ChatGPT."))
            }
            Section { usageLink }
        }
        .navigationTitle(t("Measurements", "Messwerte"))
        .navigationBarTitleDisplayMode(.inline)
    }

    private var usageLink: some View {
        Link(t("Manage usage", "Verbrauch verwalten"), destination: URL(string: "https://chatgpt.com/settings/usage")!)
    }

    private func send() {
        guard canSend else { return }
        let accepted = plan.send(draft, image: photo?.jpeg, useMemory: useMemory,
                                 allowAgents: allowAgents, allowBackground: allowBackground)
        resetPermissions()
        if accepted { typing = false; draft = ""; clearPhoto() }
    }

    private func confirm(_ action: Action) {
        guard visible, !occupied else { return }
        switch action {
        case .disconnect: resetLocalState(); plan.disconnect()
        case .clear: plan.clearChat()
        case .remove(let id): plan.removeMemory(id)
        }
    }

    private func resetPermissions() {
        useMemory = false
        allowAgents = false
        allowBackground = false
    }

    private func clearPhoto() {
        selection = nil
        photo = nil
        photoFailed = false
        resetPermissions()
    }

    private func resetLocalState() {
        path.removeAll()
        confirmation = nil
        welcome = false
        draft = ""
        note = ""
        noteFailed = false
        clearPhoto()
    }
}
