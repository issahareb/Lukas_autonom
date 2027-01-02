// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import SwiftUI

/// What opens from the tool menu. Some are pages of the app, the others are pages of the own Lukas server.
enum Tool: String, CaseIterable, Identifiable {
    case skills, inbox, knowledge, phone, studio, code, agents, plugins, numbers, wallet, lukas, settings, memory
    var id: Self { self }

    /// The personal server exposes its real draft review screen at /skills.
    /// The hosted account uses the same native list as the existing account link.
    func page(hosted: Bool) -> AppState.Tab? {
        switch self {
        case .skills: hosted ? .skills : nil
        case .inbox: .inbox
        case .memory: .memory
        case .lukas: .lukas
        case .settings: .settings
        default: nil
        }
    }

    /// Where the page lies in the dashboard.
    var path: String {
        switch self {
        case .skills: "/skills"
        case .studio: "/studio"
        case .plugins: "/plugins"
        case .code: "/development"
        case .agents: "/agents"
        case .phone: "/telefon"
        case .knowledge: "/memory"
        case .numbers: "/kennzahlen"
        case .wallet: "/wallet"
        case .inbox, .memory, .lukas, .settings: "/"
        }
    }

    var title: String {
        switch self {
        case .skills: "Skills"
        case .inbox: t("Inbox", "Posteingang")
        case .studio: t("Studio", "Studio")
        case .plugins: t("Plugins", "Plugins")
        case .code: t("Code", "Code")
        case .agents: t("Agents", "Agenten")
        case .phone: t("Phone", "Telefon")
        case .knowledge: t("Knowledge", "Wissen")
        case .numbers: t("Metrics", "Kennzahlen")
        case .wallet: t("Wallet", "Wallet")
        case .memory: t("Memory", "Gedächtnis")
        case .lukas: "Lukas"
        case .settings: t("Settings", "Einstellungen")
        }
    }

    var symbol: String {
        switch self {
        case .skills: "graduationcap"
        case .inbox: "tray"
        case .studio: "wand.and.stars"
        case .plugins: "puzzlepiece.extension"
        case .code: "chevron.left.forwardslash.chevron.right"
        case .agents: "person.2"
        case .phone: "phone"
        case .knowledge: "books.vertical"
        case .numbers: "chart.bar"
        case .wallet: "wallet.pass"
        case .memory: "brain"
        case .lukas: "waveform.circle"
        case .settings: "gearshape"
        }
    }

    /// One sentence for the demo, which has no server to show the page of.
    var about: String {
        switch self {
        case .skills: t("Review drafts, try out workflows and manage your skills.", "Entwürfe prüfen, Abläufe ausprobieren und deine Skills verwalten.")
        case .studio: t("Pictures, videos and whole campaigns. Connect Higgsfield or Kling, and Lukas works with them.", "Bilder, Videos und ganze Kampagnen. Verbinde Higgsfield oder Kling, dann arbeitet Lukas damit.")
        case .plugins: t("Mail, calendar, photo and video, shops and more, sorted by what they are for.", "Mail, Kalender, Foto und Video, Shops und mehr, sortiert nach Zweck.")
        case .code: t("Lukas’ workplace for code: repositories, changes and tests.", "Lukas’ Arbeitsplatz für Code: Projekte, Änderungen und Tests.")
        case .agents: t("Helpers with their own job. Build one, or let several talk in a group.", "Helfer mit eigener Aufgabe. Bau dir einen, oder lass mehrere in einer Gruppe sprechen.")
        case .phone: t("Every call Lukas took or made, with a summary.", "Jedes Telefonat, das Lukas geführt hat, mit Zusammenfassung.")
        case .knowledge: t("What Lukas knows and has learned: memories, diary, skills and your company.", "Was Lukas weiß und gelernt hat: Erinnerungen, Tagebuch, Skills und deine Firma.")
        case .numbers: t("Models, tokens and costs, day by day.", "Modelle, Tokens und Kosten, Tag für Tag.")
        case .wallet: t("Sign-ins, cards and addresses. Lukas uses them only after your yes.", "Anmeldungen, Karten und Adressen. Lukas nutzt sie erst nach deinem Ja.")
        case .inbox, .memory, .lukas, .settings: ""
        }
    }
}

/// Keep the first actions within one tap, including on narrow screens with larger text.
struct ToolMenu: View {
    @Environment(AppState.self) private var app
    @Environment(\.dynamicTypeSize) private var typeSize
    @State private var showsComputer = false
    @State private var query = ""
    @ScaledMetric(relativeTo: .subheadline) private var minimumWidth: CGFloat = 146

    var body: some View {
        // A single set of controls, also when the sheet has to scroll. The
        // system handles VoiceOver escape, interactive dismissal and focus.
        ScrollView {
            VStack(alignment: .leading, spacing: 16) {
                HStack {
                    Text(t("Tools", "Werkzeuge")).font(.title2.weight(.semibold)).accessibilityAddTraits(.isHeader)
                    Spacer()
                    Button { app.showsTools = false } label: {
                        Image(systemName: "xmark").font(.subheadline.weight(.semibold))
                            .frame(width: 32, height: 32).background(Color.sunken, in: .circle)
                            .frame(width: 44, height: 44).contentShape(.circle)
                    }.buttonStyle(.plain).accessibilityLabel(t("Close", "Schließen"))
                }
                if !app.isHosted {
                    HStack(spacing: 10) {
                        Image(systemName: "magnifyingglass").foregroundStyle(.muted).accessibilityHidden(true)
                        TextField(t("Find a tool", "Werkzeug suchen"), text: $query).autocorrectionDisabled().submitLabel(.search)
                            .accessibilityIdentifier("find-tool")
                        if !query.isEmpty {
                            Button { query = "" } label: {
                                Image(systemName: "xmark.circle.fill").frame(width: 44, height: 44)
                            }.buttonStyle(.plain).accessibilityLabel(t("Clear search", "Suche leeren"))
                        }
                    }
                    .padding(.horizontal, 14).frame(minHeight: 46).background(Color.sunken, in: .capsule)
                }
                sections
            }
                .foregroundStyle(.ink)
                .padding(.horizontal, 18)
                .padding(.top, 18)
                .padding(.bottom, 12)
                .frame(maxWidth: 460)
                .frame(maxWidth: .infinity)
        }
        .scrollBounceBehavior(.basedOnSize)
        .accessibilityIdentifier("tools")
        .padding(.bottom, 4)
        .safeAreaInset(edge: .bottom, spacing: 0) {
            GlassBar().padding(.bottom, 4)
        }
        .presentationDetents(detents)
        .presentationDragIndicator(.visible)
        .presentationContentInteraction(.scrolls)
        .presentationCornerRadius(30).presentationBackground(Color.paper)
        .scrollDismissesKeyboard(.interactively)
        .sheet(isPresented: $showsComputer) {
            WorkbenchView(book: app.workbench, fromTools: true)
                .presentationDetents([.large])
        }
    }

    private var detents: Set<PresentationDetent> {
        if typeSize.isAccessibilitySize { return [.large] }
        let height: CGFloat = app.isHosted ? (app.account?.isLoose == false ? 340 : 396) : 712
        return [.height(height), .large]
    }

    private var personalGroups: [[Tool]] {
        [[.skills, .inbox, .knowledge, .phone], [.studio, .code, .agents, .plugins], [.numbers, .wallet, .lukas, .settings]]
    }

    private var sections: some View {
        VStack(alignment: .leading, spacing: 16) {
            if app.isHosted {
                workplace
                // Same eligibility as AccountSections. Never load a server page for a cloud user.
                if app.account?.isLoose == false {
                    group([.skills, .memory, .lukas, .settings])
                } else {
                    group([.memory, .lukas, .settings], singleColumn: true)
                }
            } else if !query.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
                // The hosted and Personal tool sets intentionally have different routes.
                let term = query.trimmingCharacters(in: .whitespacesAndNewlines)
                let matches = personalGroups.flatMap { $0 }.filter { $0.title.localizedCaseInsensitiveContains(term) }
                let foundWorkplace = [t("Workspace", "Arbeitsplatz"), workplaceDetail, app.runtimeLabel, "Server", "IDE", "Computer"]
                    .contains { $0.localizedCaseInsensitiveContains(term) }
                if foundWorkplace { workplace }
                if matches.isEmpty && !foundWorkplace { ContentUnavailableView.search(text: query) }
                if !matches.isEmpty { group(matches, singleColumn: true) }
            } else {
                group(personalGroups[0], title: t("Quick access", "Schnellzugriff"))
                workplace
                group(personalGroups[1], title: t("Create", "Erstellen"))
                group(personalGroups[2], title: t("Manage", "Verwalten"))
            }
        }
    }

    // A native sheet keeps the current chat in place. Never use the operator's
    // /development web page or choose an account from a client-supplied ID.
    private var workplace: some View {
        Button { showsComputer = true } label: {
            HStack(spacing: 12) {
                Image(systemName: app.isHosted ? "desktopcomputer" : "laptopcomputer")
                    .font(.title3).foregroundStyle(.glowText).frame(width: 26)
                VStack(alignment: .leading, spacing: 3) {
                    Text(app.isHosted ? t("My computer", "Mein Rechner") : t("Workspace", "Arbeitsplatz"))
                        .font(.headline).foregroundStyle(.ink)
                    Text(verbatim: app.runtimeLabel).font(.footnote).foregroundStyle(.ink)
                        .fixedSize(horizontal: false, vertical: true).accessibilityIdentifier("tool-lukas-server")
                    if app.workspaces.target != .primary {
                        Text(verbatim: app.workspaceTitle).font(.footnote.weight(.medium))
                    }
                    Text(workplaceDetail).font(.footnote).foregroundStyle(.muted)
                }
                Spacer(minLength: 0)
                Image(systemName: "chevron.right").font(.footnote).foregroundStyle(.muted)
            }
            .padding(.horizontal, 14).padding(.vertical, 11)
            .frame(maxWidth: .infinity, minHeight: 66, alignment: .leading)
            .background(Color.card.opacity(0.65), in: .rect(cornerRadius: 16, style: .continuous))
            .contentShape(.rect)
        }
        .buttonStyle(.plain)
        .accessibilityIdentifier("tool-computer")
    }

    private var workplaceDetail: String {
        guard app.computerCloud != nil else { return t("Editor on this iPhone", "Editor auf diesem iPhone") }
        guard let account = app.computerAccount else { return t("Check access", "Zugang prüfen") }
        if account.guest != nil || account.isFree { return t("Local editor · Linux with Pro or Max", "Lokaler Editor · Linux mit Pro oder Max") }
        guard let plan = app.offer?.plans.first(where: { $0.name == account.plan }) else {
            return t("Check computer access", "Rechnerzugang prüfen")
        }
        guard plan.computer == true && plan.ide == true else {
            return t("Cloud IDE unavailable", "Cloud-IDE nicht verfügbar")
        }
        return t("Cloud computer · Linux", "Cloud-Rechner · Linux")
    }

    private func group(_ tools: [Tool], title: String? = nil, singleColumn: Bool = false) -> some View {
        let compact = singleColumn || typeSize.isAccessibilitySize
        let columns = compact ? [GridItem(.flexible())] : [GridItem(.adaptive(minimum: max(146, minimumWidth)), spacing: 8)]
        return VStack(alignment: .leading, spacing: 7) {
            if let title {
                Text(title)
                    .sectionCaption().padding(.horizontal, 4)
            }
            LazyVGrid(columns: columns, alignment: .leading, spacing: 7) {
                ForEach(tools) { tool in button(tool) }
            }
        }
    }

    private func button(_ tool: Tool) -> some View {
        let isOpen = app.isOpen(tool), count = tool == .inbox ? app.waiting : 0
        return Button { app.open(tool) } label: {
            HStack(spacing: 9) {
                Image(systemName: tool.symbol)
                    .font(.system(size: 17, weight: .semibold))
                    .foregroundStyle(isOpen ? Color.onGlow : .ink)
                    .frame(width: 29, height: 32)
                    .overlay(alignment: .topTrailing) {
                        if count > 0 { CountBadge(count: count).offset(x: 6, y: -4) }
                    }
                Text(tool.title)
                    .font(.subheadline.weight(isOpen ? .bold : .medium))
                    .foregroundStyle(isOpen ? Color.onGlow : .ink)
                    .multilineTextAlignment(.leading)
                    .fixedSize(horizontal: false, vertical: true)
            }
            .padding(.horizontal, 9).padding(.vertical, 7)
            .frame(maxWidth: .infinity, minHeight: 48, alignment: .leading)
            .background(isOpen ? Color.glow : .card, in: .rect(cornerRadius: 16, style: .continuous))
            .contentShape(.rect)
        }
        .buttonStyle(.plain)
        .contentShape(.rect)
        .accessibilityLabel(tool.title).accessibilityValue(count > 0 ? t("\(count) waiting", "\(count) offen") : "")
        .accessibilityAddTraits(isOpen ? .isSelected : []).accessibilityIdentifier("tool-\(tool.rawValue)")
    }
}

struct CountBadge: View {
    let count: Int
    var body: some View {
        Text(count > 99 ? "99+" : "\(count)").font(.system(size: 11, weight: .bold)).monospacedDigit().foregroundStyle(.onGlow)
            .padding(.horizontal, 5).frame(minWidth: 18, minHeight: 18).background(Color.spark, in: .capsule)
    }
}
