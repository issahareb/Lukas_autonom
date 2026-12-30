// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import LukasKit
import SwiftUI

/// How Lukas is doing, the emergency stop and everything the app may do on this phone.
struct HomeView: View {
    @Environment(AppState.self) private var app
    @Environment(\.openURL) private var openURL
    @State private var status: LukasStatus?
    @State private var stop: EmergencyStop?
    @State private var usage: (card: UsageToday, arrived: Date)?
    @State private var problem: String?
    @State private var isStopping = false
    @State private var asksToStop = false
    @State private var asksToLeave = false
    @State private var asksForNotifications = false
    @State private var headFrame = CGRect.zero
    @State private var brainKit: BrainKit?

    var body: some View {
        @Bindable var app = app
        NavigationStack {
            Form {
                Section { face }.listRowBackground(Color.clear).listRowInsets(EdgeInsets())
                if app.isDemo { Section { DemoNote() }.plainRow() }
                Section { emergency } footer: {
                    Text(app.isHosted ? t("The stop ends every running answer, also on your other devices. Lukas begins nothing new until you release it.",
                                          "Der Stopp beendet jede laufende Antwort, auch auf deinen anderen Geräten. Lukas beginnt nichts Neues, bis du ihn löst.")
                         : t("The stop blocks actions with outside effects, such as emails, calls and orders, and work Lukas starts on its own. You can keep chatting.",
                           "Der Stopp sperrt Aktionen mit Wirkung nach außen, zum Beispiel Mails, Anrufe und Bestellungen, und Arbeit, die Lukas selbst beginnt. Schreiben könnt ihr weiter."))
                }
                .listRowBackground(Color.sunken)
                if let usage {
                    Section { TodayCard(usage: usage.card, arrived: usage.arrived, enter: enter, upgrade: app.account?.isFree == true ? { app.showsPlans = true } : nil) }.listRowBackground(Color.clear).listRowInsets(EdgeInsets())
                }
                Group {
                    Section {
                        NavigationLink { ColourPage() } label: {
                            LabeledContent(t("Lukas’ colour", "Lukas’ Farbe")) { Circle().fill(Color.glow).stroke(Color.line).frame(width: 24, height: 24).accessibilityHidden(true) }
                        }
                        .accessibilityIdentifier("colour")
                    }
                    if app.isHosted {
                        AccountSections()
                        Section(t("On this iPhone", "Auf diesem iPhone")) {
                            Toggle(t("Lock the app with Face ID", "App mit Face ID sperren"), isOn: $app.locksWithFaceID)
                            if app.account?.isFree == false || app.reminds {
                                Toggle(t("Tell me when a job is done", "Bescheid geben, wenn ein Auftrag fertig ist"), isOn: Binding(get: { app.reminds }, set: { remind($0) }))
                            }
                        }
                        Section { NavigationLink(t("Who receives your messages", "Wer deine Nachrichten bekommt")) { recipients } }
                    } else if !app.isDemo {
                        Section {
                            Toggle(t("Lock the app with Face ID", "App mit Face ID sperren"), isOn: $app.locksWithFaceID)
                            Toggle(t("Face ID before sensitive approvals", "Face ID vor heiklen Freigaben"), isOn: $app.confirmsWithFaceID)
                            Toggle(t("Tell me when something is waiting", "Bescheid geben, wenn etwas wartet"), isOn: Binding(get: { app.reminds }, set: { remind($0) }))
                        } header: { Text(t("On this iPhone", "Auf diesem iPhone")) } footer: {
                            Text(t("The app looks from time to time, iOS decides when. It can take a while. The notification does not say what it is about.",
                                   "Die App sieht von Zeit zu Zeit nach, wann genau, entscheidet iOS. Das kann dauern. Der Hinweis verrät nicht, worum es geht."))
                        }
                        Section(t("Connection", "Verbindung")) {
                            LabeledContent(t("Server", "Server"), value: app.address?.host ?? "")
                            NavigationLink(t("Who receives your messages", "Wer deine Nachrichten bekommt")) { recipients }
                        }
                    }
                    Section(t("About the app", "Über die App")) {
                        link(t("Help and contact", "Hilfe und Kontakt"), Links.support)
                        link(t("Privacy", "Datenschutz"), Links.privacy)
                        link(t("Source code (AGPL-3.0)", "Quellcode (AGPL-3.0)"), Links.source)
                        LabeledContent(t("Version", "Version"), value: version)
                    }
                    Section {
                        Button(leave, role: .destructive) { asksToLeave = true }
                            .accessibilityIdentifier("leave")
                    }
                }
                .listRowBackground(Color.sunken)
            }
            .scrollContentBackground(.hidden).background(Color.paper).tint(.glowText)
            .contentMargins(.top, 6, for: .scrollContent).listSectionSpacing(18).solidTopEdge().floatingBottom {}
            .navigationTitle("Lukas").navigationBarTitleDisplayMode(.inline)
            .refreshable { await load(); await loadUsage() }
            .task(id: app.tab) { if app.tab == .lukas { await load(); await app.brain.load(app) } }
            .task(id: app.tab) { if app.tab == .lukas { await followUsage() } }
            .task { brainKit = await BrainKit.shared.value }
        }
        .alert(t("Notifications are switched off for this app.", "Mitteilungen sind für diese App ausgeschaltet."), isPresented: $asksForNotifications) {
            Button(t("Open settings", "Einstellungen öffnen")) { if let url = URL(string: UIApplication.openSettingsURLString) { openURL(url) } }
            Button(t("Cancel", "Abbrechen"), role: .cancel) {}
        }
        .confirmationDialog(t("Stop Lukas?", "Lukas anhalten?"), isPresented: $asksToStop, titleVisibility: .visible) {
            Button(t("Stop now", "Jetzt anhalten"), role: .destructive) { setStop(true) }.accessibilityIdentifier("stop-now")
        } message: { Text(t("Takes effect at once and stays until you release it.", "Gilt sofort und bleibt, bis du ihn wieder löst.")) }
        .confirmationDialog(app.isDemo ? t("Leave the demo?", "Demo verlassen?") : app.isHosted ? t("Sign out?", "Abmelden?") : t("Disconnect from \(app.address?.host ?? "")?", "Verbindung zu \(app.address?.host ?? "") trennen?"),
                            isPresented: $asksToLeave, titleVisibility: .visible) {
            Button(app.isDemo ? t("Leave", "Verlassen") : app.isHosted ? t("Sign out", "Abmelden") : t("Disconnect", "Trennen"), role: .destructive) { app.signOut() }.accessibilityIdentifier("leave-now")
        } message: {
            if app.account?.isLoose == true {
                Text(t("You have no sign-in yet, so you could not come back to this Lukas. Add one first if you want to keep him.", "Du hast noch keine Anmeldung und kämst zu diesem Lukas nicht zurück. Füge vorher eine hinzu, wenn du ihn behalten möchtest."))
            } else if app.isHosted {
                Text(t("Everything is removed from this iPhone. Your account keeps your conversations for the next time.", "Von diesem iPhone verschwindet alles. Dein Konto behält deine Gespräche für das nächste Mal."))
            } else if !app.isDemo {
                Text(t("The access code and all files are removed from this iPhone. Your server keeps its data. You can delete single conversations in the list.",
                       "Zugangscode und alle Dateien verschwinden von diesem iPhone. Dein Server behält seine Daten. Einzelne Gespräche löschst du in der Liste."))
            }
        }
    }

    private var face: some View {
        VStack(spacing: 14) {
            VStack(spacing: 8) {
                HeadView(expression: isHalted ? .sleepy : expression, plays: true).frame(width: 148, height: 148)
                    .onGeometryChange(for: CGRect.self) { $0.frame(in: .global) } action: { headFrame = $0 }
                    // The way into his head takes over the same picture.
                    .opacity(app.brain.hidesHead ? 0 : 1)
                if let status {
                    Text(isHalted ? t("On hold", "Angehalten") : Words.mood(status.mood)).font(.title.weight(.heavy))
                    if !status.note.isEmpty && !isHalted { Text(status.note).font(.subheadline).multilineTextAlignment(.center).lineLimit(4) }
                }
            }
            .padding(.horizontal, 16).padding(.top, 14).padding(.bottom, 16).frame(maxWidth: .infinity)
            .foregroundStyle(isHalted ? Color.ink : .onStage)
            .background(isHalted ? Color.sunken : .stage, in: .rect(cornerRadius: 32, style: .continuous))
            .animation(.smooth, value: isHalted)
            if let status { brain(status) }
            if let problem { ProblemNote(text: problem, action: (t("Try again", "Nochmal"), { Task { await load() } })) }
        }
        .padding(.vertical, 6)
    }

    /// His brain, small and alive. A tap leads through his face into it.
    private func brain(_ status: LukasStatus) -> some View {
        Button { if app.brain.entry == nil { app.brain.entry = .init(head: headFrame, expression: isHalted ? .sleepy : expression) } } label: {
            ZStack(alignment: .bottom) {
                if let brainKit { SmallBrain(kit: brainKit, space: app.brain.space, rests: app.tab != .lukas || app.brain.hidesHead).padding(.bottom, 34).transition(.opacity) }
                HStack(alignment: .lastTextBaseline) {
                    VStack(alignment: .leading, spacing: 2) {
                        Text(t("His brain", "Sein Gehirn")).font(.headline)
                        Text(counts(status)).font(.footnote).opacity(0.7)
                    }
                    Spacer()
                    Image(systemName: "arrow.up.left.and.arrow.down.right").font(.footnote.weight(.bold)).opacity(0.7)
                }
                .foregroundStyle(.white).padding(18)
            }
            .frame(maxWidth: .infinity).frame(height: 262, alignment: .bottom)
            .background(Color(uiColor: UIColor(hex: 0x0A0B09)))
            .clipShape(.rect(cornerRadius: 32, style: .continuous)).contentShape(.rect(cornerRadius: 32, style: .continuous))
            .animation(.smooth(duration: 0.8), value: brainKit == nil)
        }
        .buttonStyle(.plain)
        .accessibilityLabel(t("His brain", "Sein Gehirn") + ", " + counts(status)).accessibilityHint(t("Opens his head", "Öffnet seinen Kopf")).accessibilityIdentifier("brain")
    }

    private func counts(_ status: LukasStatus) -> String {
        let memories = status.memoriesCount, goals = status.activeGoalsCount
        let first = "\(memories.formatted(.number.locale(AppLanguage.locale))) " + (memories == 1 ? t("memory", "Erinnerung") : t("memories", "Erinnerungen"))
        return app.isHosted || goals == 0 ? first : first + ", \(goals) " + (goals == 1 ? t("goal", "Ziel") : t("goals", "Ziele"))
    }

    private var isHalted: Bool { stop?.aktiv == true }

    private var expression: FaceExpression {
        switch status?.mood {
        case "frustrated": .frustrated
        case "tired": .sleepy
        case "suspicious", "curious", "scattered": .curious
        case "energized", "inspired": .delighted
        case nil: .neutral
        default: .happy
        }
    }

    @ViewBuilder private var emergency: some View {
        if let stop {
            if stop.aktiv {
                VStack(alignment: .leading, spacing: 12) {
                    Label(t("Emergency stop is active", "Not-Stopp ist aktiv"), systemImage: "stop.circle.fill").font(.headline).foregroundStyle(.bad)
                    if !stop.grund.isEmpty { Text(stop.grund).font(.subheadline).foregroundStyle(.muted) }
                    Button(t("Release", "Wieder freigeben")) { setStop(false) }.buttonStyle(.quietWide).disabled(isStopping).accessibilityIdentifier("release")
                }
                .padding(.vertical, 6)
            } else {
                Button { asksToStop = true } label: { Label(t("Emergency stop", "Not-Stopp"), systemImage: "stop.circle").foregroundStyle(.bad) }
                    .disabled(isStopping).accessibilityIdentifier("emergency-stop")
                if let lock = stop.startsperre, !lock.isEmpty { Text(t("Autonomous work is blocked: \(lock)", "Selbstständige Arbeit ist gesperrt: \(lock)")).font(.footnote).foregroundStyle(.muted) }
            }
        } else { ProgressView() }
    }

    private var recipients: some View {
        ScrollView { Recipients(host: app.address?.host ?? "", providers: app.providers, isHosted: app.isHosted).padding(24) }
            .floatingBottom {}
            .background(Color.paper).foregroundStyle(.ink)
            .navigationTitle(t("Recipients", "Empfänger")).navigationBarTitleDisplayMode(.inline)
    }

    private func link(_ title: String, _ url: URL) -> some View {
        Link(destination: url) {
            HStack { Text(title).foregroundStyle(.ink); Spacer(); Image(systemName: "arrow.up.right").font(.footnote).foregroundStyle(.muted) }
        }
    }

    private var leave: String { app.isDemo ? t("Leave the demo", "Demo verlassen") : app.isHosted ? t("Sign out", "Abmelden") : t("Disconnect", "Verbindung trennen") }

    private var version: String {
        let info = Bundle.main.infoDictionary
        return "\(info?["CFBundleShortVersionString"] as? String ?? "") (\(info?["CFBundleVersion"] as? String ?? ""))"
    }

    private func load() async {
        guard let service = app.service else { return }
        do {
            async let mood = service.status()
            async let halt = service.emergencyStop()
            (status, stop) = try await (mood, halt)
            if let status, !app.isHosted { app.hear(status) }
            problem = nil
        } catch {
            problem = ChatModel.reason(error) == .unauthorized ? (app.isHosted ? t("You are signed out.", "Du bist abgemeldet.") : t("The access code no longer works.", "Der Zugangscode gilt nicht mehr.")) : t("Lukas cannot be reached.", "Lukas ist nicht erreichbar.")
        }
    }

    /// Only while this screen is open. Running work wants a fresher number.
    private func followUsage() async {
        while !Task.isCancelled {
            await loadUsage()
            try? await Task.sleep(for: .seconds(usage?.card.running.isEmpty == false ? 5 : 30))
        }
    }

    private func loadUsage() async {
        guard let service = app.service, let card = try? await service.usage(since: Calendar.current.startOfDay(for: .now)) else { return }
        usage = (card, .now)
    }

    private func enter(_ credit: UsageToday.Credit, _ usd: Double) async -> Bool {
        guard let service = app.service else { return false }
        do { try await service.enter(balance: usd, for: credit.id) } catch { return false }
        await loadUsage()
        return true
    }

    private func setStop(_ active: Bool) {
        guard let service = app.service else { return }
        isStopping = true
        Task {
            defer { isStopping = false }
            // Stopping must be quick. Letting actions run again needs the owner of the phone.
            if !active, app.confirmsWithFaceID, !app.isDemo { guard await AppState.isOwner(t("Release the emergency stop", "Not-Stopp lösen")) else { return } }
            do { stop = try await service.setEmergencyStop(active, reason: active ? t("Stopped in the iPhone app", "In der iPhone-App angehalten") : "") }
            catch { problem = active ? t("The stop was NOT set. Lukas cannot be reached.", "Der Stopp wurde NICHT gesetzt. Lukas ist nicht erreichbar.") : t("The stop is still active.", "Der Stopp ist weiter aktiv.") }
        }
    }

    private func remind(_ wanted: Bool) {
        guard wanted else { app.reminds = false; Reminders.cancel(); return }
        Task {
            if await Reminders.allow() { app.reminds = true; Reminders.plan() } else { asksForNotifications = true }
        }
    }
}

/// The server stores moods as English keys.
enum Words {
    static func mood(_ key: String) -> String {
        let german = ["curious": "Neugierig", "focused": "Konzentriert", "energized": "Aufgedreht", "frustrated": "Gereizt", "cold": "Kühl", "scattered": "Zerstreut",
                      "suspicious": "Misstrauisch", "inspired": "Inspiriert", "neutral": "Ausgeglichen", "calm": "Ruhig", "tired": "Müde"]
        let text = AppLanguage.code == "de" ? german[key] ?? key : key
        return text.prefix(1).uppercased() + text.dropFirst()
    }
}
