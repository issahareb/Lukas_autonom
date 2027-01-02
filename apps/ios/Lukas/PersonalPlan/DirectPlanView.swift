// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import LukasKit
import SwiftUI

/// The signed-in app only presents a routing sheet. A phone without a Lukas
/// account uses ConversationView and the same ChatModel with a local store.
struct DirectPlanView: View {
    @Bindable var plan: DirectPlan
    @Environment(AppState.self) private var app
    @Environment(\.scenePhase) private var phase
    @Environment(\.dismiss) private var dismiss
    @State private var note = ""
    @State private var confirmDisconnect = false
    @State private var confirmClear = false
    @State private var showOptions = false
    #if DEBUG && LUKAS_PLAN_COMPARISON
    @State private var showComparison = false
    @State private var showPairs = false
    @State private var preparedExample = false

    private func prepareComparison(_ prompt: String) -> Bool {
        guard !locked, !inUse, plan.identity != nil, plan.selected, !plan.useCloud,
              let chat = local ? plan.localChat : app.chat,
              !chat.isBusy, !chat.isLoading, !chat.isUploading, chat.messages.isEmpty,
              chat.pending.isEmpty, chat.waiting.isEmpty, chat.draft.isEmpty,
              chat.about == nil, chat.openApprovals.isEmpty else { return false }
        chat.draft = prompt
        preparedExample = true
        return true
    }
    #endif
    private var local: Bool { app.service == nil }
    private var locked: Bool { app.isLocked || phase != .active || app.directPlanScope != plan.scope }
    private var inUse: Bool { plan.running || plan.busy || app.chat?.isBusy == true || app.chat?.waiting.isEmpty == false || plan.localChat?.isBusy == true }

    var body: some View {
        NavigationStack {
            Group {
                if local, let chat = plan.localChat {
                    ConversationView(chat: chat).id(ObjectIdentifier(chat))
                        .navigationDestination(isPresented: $showOptions) { options }
                        .toolbar {
                            ToolbarItem(placement: .primaryAction) {
                                Button { showOptions = true } label: { Label("ChatGPT", systemImage: "slider.horizontal.3") }
                            }
                        }
                } else { options }
            }
            .background(Color.paper).foregroundStyle(.ink)
            .navigationTitle(local ? "L.U.K.A.S." : t("Chat usage", "Chat-Abrechnung"))
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button(t("Done", "Fertig")) { dismiss() }
                        .disabled(local && plan.running)
                }
            }
        }
        #if DEBUG && LUKAS_PLAN_COMPARISON
        .sheet(isPresented:$showComparison, onDismiss: {
            if preparedExample && !locked {
                if local { showOptions=false } else { dismiss() }
            }
            preparedExample=false
        }) {
            if !locked, plan.identity != nil { PlanComparison(loadPrompt:prepareComparison) }
        }
        .sheet(isPresented:$showPairs) {
            if !locked, plan.identity != nil {
                PlanMeasurements(runs:plan.comparisonRuns,notes:$plan.comparisonNotes).privacySensitive()
            }
        }
        #endif
        .task(id: plan.identity?.session) { await plan.refreshCloudOption() }
        .onChange(of: plan.identity?.session) { _, current in
            if current == nil { showOptions = false; note = "" }
        }
        .onDisappear { plan.saveOptions() }
        .interactiveDismissDisabled(local && plan.running)
        .presentationDetents([.large]).presentationBackground(Color.paper)
        .tint(.glowText).privacySensitive()
        .opacity(locked ? 0 : 1).allowsHitTesting(!locked).accessibilityHidden(locked)
        .confirmationDialog(t("Disconnect ChatGPT?", "ChatGPT trennen?"), isPresented: $confirmDisconnect) {
            Button(t("Disconnect", "Trennen"), role: .destructive) {
                guard !locked && !inUse else { return }
                plan.disconnect()
            }
            Button(t("Cancel", "Abbrechen"), role: .cancel) {}
        } message: {
            Text(local ? t("This also deletes the local chat and local notes.", "Damit löschst du auch den lokalen Chat und die lokalen Notizen.")
                 : t("Stop cloud plan tasks from this session and disconnect this iPhone. Your chats and memories stay in Lukas.", "Cloud-Aufträge mit Abo aus dieser Sitzung stoppen und dieses iPhone trennen. Gespräche und Erinnerungen bleiben in Lukas."))
        }
        .confirmationDialog(t("Delete local chat?", "Lokalen Chat löschen?"), isPresented: $confirmClear) {
            Button(t("Delete", "Löschen"), role: .destructive) { if !locked && !inUse { plan.clearLocalChat() } }
        }
    }

    private var options: some View {
        Form {
            if !local {
                Section {
                    route(false, title: t("Lukas allowance", "Lukas-Kontingent"), icon: "sparkles")
                    if plan.identity != nil {
                        route(true, title: t("ChatGPT plan", "ChatGPT-Abo"), icon: "person.crop.circle")
                    }
                } header: { Text(t("For new messages", "Für neue Nachrichten")) }
                footer: {
                    Text(t("The chat stays in Lukas. With ChatGPT the relevant history, files, enabled memories and tool results go to OpenAI.",
                           "Der Chat bleibt in Lukas. Mit ChatGPT gehen relevante Nachrichten, Dateien, freigegebene Erinnerungen und Werkzeugergebnisse an OpenAI."))
                }
            }
            if let message = plan.notice {
                Section { Text(message).foregroundStyle(.warn).font(.footnote) }
            }
            if let identity = plan.identity {
                Section {
                    LabeledContent("ChatGPT", value: identity.account)
                    Picker(t("Model", "Modell"), selection: $plan.model) {
                        ForEach(identity.models, id: \.self) { Text($0).tag($0) }
                    }.accessibilityIdentifier("direct-plan-model")
                } footer: {
                    Text(local
                        ? t("This chat is saved only on this iPhone. The conversation and the selected photo go to OpenAI when you send.",
                            "Dieser Chat bleibt auf deinem iPhone gespeichert. Beim Senden gehen Gesprächskontext und ausgewähltes Foto an OpenAI.")
                        : t("By default this iPhone sends requests directly to OpenAI. Lukas saves messages, actions and results in this conversation. Your device login stays on this iPhone.",
                            "Standardmäßig sendet das iPhone Anfragen direkt an OpenAI. Lukas speichert Nachrichten, Aktionen und Ergebnisse im selben Gespräch. Deine Geräteanmeldung bleibt auf diesem iPhone."))
                }.disabled(inUse)
                if local { localMemory }
                optionsSection
                if !local && !plan.selected {
                    Section {
                        Button(t("Use ChatGPT in this chat", "In diesem Chat mit ChatGPT fortfahren")) { select(true) }
                            .accessibilityIdentifier("direct-plan-select")
                    }.disabled(inUse)
                }
                Section {
                    #if DEBUG && LUKAS_PLAN_COMPARISON
                    Button(t("Compare five tasks","Fünf Aufgaben vergleichen")) { showComparison=true }.disabled(inUse)
                    Button(t("Compare usage","Verbrauch vergleichen")) { showPairs=true }
                        .disabled(inUse || plan.comparisonRuns.isEmpty)
                    #endif
                    NavigationLink { measurements } label: { Label(t("Last iPhone task", "Letzter iPhone-Auftrag"), systemImage: "chart.bar") }
                    usageLink
                    Button(t("Disconnect ChatGPT", "ChatGPT trennen"), role: .destructive) { confirmDisconnect = true }
                        .disabled(inUse)
                } footer: { Text(usageNote) }
            } else {
                Section {
                    Label(t("Use your ChatGPT plan", "ChatGPT-Abo nutzen"), systemImage: "iphone")
                        .font(.headline)
                    Text(local
                        ? t("Start on this iPhone without a Lukas account. This device has no access to memories, files or tools of a signed-out account.",
                            "Starte auf diesem iPhone ohne Lukas-Konto. Erinnerungen, Dateien und Werkzeuge eines abgemeldeten Kontos bleiben gesperrt.")
                        : t("Choose your own ChatGPT account for model calls. Keep the current chat, its files and your Lukas tools.",
                            "Wähle dein ChatGPT-Konto für die Modellaufrufe. Du behältst den Chat mit seinen Dateien und deinen Lukas-Werkzeugen."))
                    Text(usageNote).font(.footnote)
                    if local {
                        Text(t("OpenAI receives recent conversation context and selected photos. Messages are stored locally.",
                               "OpenAI erhält den aktuellen Gesprächskontext und ausgewählte Fotos. Nachrichten werden lokal gespeichert."))
                            .font(.footnote)
                    }
                    Button { if !locked && !inUse { plan.connect() } } label: {
                        HStack(spacing: 10) {
                            if plan.busy { ProgressView() }
                            else { Image("ChatGPT").renderingMode(.template).resizable().scaledToFit().frame(width: 21, height: 21) }
                            Text(t("Continue with ChatGPT", "Mit ChatGPT fortfahren"))
                        }
                    }.buttonStyle(.actionWide).disabled(inUse).accessibilityIdentifier("direct-plan-login")
                }
                Section {
                    usageLink
                    Link(t("Lukas privacy", "Lukas-Datenschutz"), destination: Links.privacy)
                    Link(t("OpenAI privacy", "OpenAI-Datenschutz"), destination: URL(string: "https://openai.com/policies/privacy-policy/")!)
                }
            }
        }
        .navigationTitle(local ? "ChatGPT" : t("Chat usage", "Chat-Abrechnung"))
        .navigationBarTitleDisplayMode(.inline)
    }

    private func route(_ usePlan: Bool, title: String, icon: String) -> some View {
        Button { select(usePlan) } label: {
            HStack {
                Label(title, systemImage: icon).foregroundStyle(.ink)
                Spacer()
                if plan.selected == usePlan { Image(systemName: "checkmark.circle.fill").foregroundStyle(.glowText) }
            }.contentShape(.rect)
        }
        .disabled(inUse)
        .accessibilityIdentifier(usePlan ? "funding-chatgpt" : "funding-lukas")
        .accessibilityAddTraits(plan.selected == usePlan ? .isSelected : [])
    }

    private func select(_ enabled: Bool) {
        guard !locked, !inUse else { return }
        plan.select(enabled)
        if plan.selected == enabled { dismiss() }
    }

    @ViewBuilder private var optionsSection: some View {
        Section {
            Toggle(t("Use memory", "Gedächtnis nutzen"), isOn: $plan.useMemory)
                .accessibilityIdentifier("funding-memory")
            if !local {
                Toggle(t("Use Lukas tools", "Lukas-Werkzeuge nutzen"), isOn: $plan.useTools)
            }
            Toggle(t("Allow subagents", "Unteragenten erlauben"), isOn: $plan.allowAgents)
            Stepper(t("Model calls per task: \(plan.callLimit)", "Modellaufrufe pro Auftrag: \(plan.callLimit)"),
                    value: $plan.callLimit, in: 4...96, step: 4)
        } header: { Text(t("ChatGPT plan", "ChatGPT-Abo")) } footer: {
            Text(t("Relevant memories can go to OpenAI. Subagents share this allowance. External services can have their own costs. Sensitive actions require approval.",
                   "Passende Erinnerungen können an OpenAI gehen. Unteragenten teilen sich das Limit. Externe Dienste können eigene Kosten verursachen. Sensible Aktionen erfordern deine Freigabe."))
        }.disabled(inUse)
        if !local && (plan.cloudAvailable || plan.useCloud) {
            Section {
                Toggle(t("Run in Lukas Cloud", "In der Lukas-Cloud ausführen"), isOn: $plan.useCloud)
                    .accessibilityIdentifier("plan-cloud-next")
            } header: { Text(t("Next ChatGPT request only", "Nur für den nächsten ChatGPT-Auftrag")) } footer: {
                Text(plan.cloudAvailable
                    ? t("Allow Lukas Cloud to use the ChatGPT plan authorized for your Lukas account. It can send this task and enabled context to OpenAI and continue after you close the app. Wait for acceptance before closing. This task can run for up to 20 minutes. Return here to stop it or approve an action within two minutes.",
                        "Du erlaubst der Lukas-Cloud, das für dein Lukas-Konto freigegebene ChatGPT-Abo zu nutzen. Sie kann Auftrag und freigegebenen Kontext an OpenAI senden und bei geschlossener App weiterarbeiten. Warte vor dem Schließen auf die Bestätigung. Die Laufzeit beträgt höchstens 20 Minuten. Hier kannst du stoppen oder eine Aktion innerhalb von zwei Minuten freigeben.")
                    : t("Cloud unavailable. Turn this off to use your iPhone.", "Cloud nicht verfügbar. Zum Ausführen auf dem iPhone ausschalten."))
            }.disabled(inUse)
        }
        if !plan.useCloud { deviceBackground }
    }

    private var deviceBackground: some View {
        Section {
            Toggle(t("Continue after switching apps", "Nach App-Wechsel weiterarbeiten"), isOn: $plan.useBackground)
                .accessibilityIdentifier("direct-plan-background")
        } header: { Text(t("Next request only", "Nur für die nächste Anfrage")) } footer: {
            Text(t("iOS may stop the task. Force-quitting stops it. There is no automatic cloud takeover or switch to API billing.",
                   "iOS kann den Auftrag stoppen. Wenn du die App wegwischst, endet die Ausführung. Es gibt keine automatische Cloud-Übernahme oder Umstellung auf API-Abrechnung."))
        }.disabled(inUse)
    }

    private var usageNote: String {
        t("ChatGPT limits and any credits you allow apply. Voice and media generation are separate. No automatic fallback.",
          "Es gelten deine ChatGPT-Limits und freigegebene Credits. Sprache und Medienerzeugung sind separat. Kein automatischer Wechsel auf ein anderes Kontingent.")
    }

    private var localMemory: some View {
        Section {
            TextField(t("Add a memory", "Erinnerung hinzufügen"), text: $note, axis: .vertical)
            Button(t("Save on this iPhone", "Auf diesem iPhone speichern")) {
                if plan.remember(note) { note = "" }
            }.disabled(note.isEmpty)
            ForEach(plan.memories) { item in
                HStack {
                    Text(item.text)
                    Spacer()
                    Button(role: .destructive) { plan.removeMemory(item.id) } label: {
                        Image(systemName: "trash").accessibilityLabel(t("Delete", "Löschen"))
                    }
                }
            }
            Button(t("Delete local chat", "Lokalen Chat löschen"), role: .destructive) { confirmClear = true }
        } header: { Text(t("This iPhone", "Dieses iPhone")) }.disabled(inUse)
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
                Text(t("Only the latest task run on this iPhone is shown. Token counts alone cannot tell you what percentage of your plan was used. Review your usage and limits in ChatGPT.",
                       "Hier siehst du den letzten auf diesem iPhone ausgeführten Auftrag. Tokenwerte allein zeigen nicht, wie viel Prozent deines Abos verbraucht wurden. Verbrauch und Limits siehst du in ChatGPT."))
            }
            Section { usageLink }
        }
        .navigationTitle(t("Measurements", "Messwerte"))
        .navigationBarTitleDisplayMode(.inline)
    }

    private var usageLink: some View {
        Link(t("Manage usage", "Verbrauch verwalten"), destination: URL(string: "https://chatgpt.com/settings/usage")!)
    }


}

/// Approval is local, scoped to one server challenge and usable only in the foreground.
struct DirectPlanApprovalView: View {
    @Environment(AppState.self) private var app
    @Environment(\.scenePhase) private var phase
    let plan: DirectPlan
    let item: PlanPermission
    @State private var deciding = false

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    Text(item.name).font(.headline)
                    Text(item.detail)
                } header: { Text(t("Review action", "Aktion prüfen")) }
                Section {
                    Text(item.arguments).font(.footnote.monospaced()).textSelection(.enabled)
                } header: { Text(t("Exact parameters", "Genaue Angaben")) }
                Section {
                    Button(t("Allow once", "Einmal erlauben")) {
                        guard !deciding else { return }
                        deciding = true
                        Task { @MainActor in
                            var allow = true
                            if app.confirmsWithFaceID {
                                allow = await AppState.isOwner(t("Confirm this action", "Diese Aktion bestätigen"))
                            }
                            plan.resolve(item.id, allowed: allow && !app.isLocked)
                            deciding = false
                        }
                    }.disabled(deciding).accessibilityIdentifier("direct-plan-approve")
                    Button(t("Decline", "Ablehnen"), role: .destructive) { plan.resolve(item.id, allowed: false) }
                }
            }.navigationTitle(t("Approval", "Freigabe")).navigationBarTitleDisplayMode(.inline)
        }
        .privacySensitive()
        .opacity(phase == .active && !app.isLocked ? 1 : 0)
        .allowsHitTesting(phase == .active && !app.isLocked)
        .onDisappear { plan.resolve(item.id, allowed: false) }
    }
}
