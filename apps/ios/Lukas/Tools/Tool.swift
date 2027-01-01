// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import SwiftUI

/// What opens from the tool menu. Some are pages of the app, the others are pages of the own Lukas server.
enum Tool: String, CaseIterable, Identifiable {
    case inbox, studio, plugins, code, agents, phone, knowledge, numbers, wallet, memory, lukas, settings
    var id: Self { self }

    /// The hosted Lukas has no studio, no phone and nothing that waits for a yes.
    @MainActor static func offered(_ app: AppState) -> [Tool] {
        app.isHosted ? [.memory, .lukas, .settings] : allCases.filter { $0 != .memory }
    }

    /// nil: the server has the page.
    var page: AppState.Tab? {
        switch self {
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

/// The tools as a calm grid on glass. It grows out of the bar.
struct ToolMenu: View {
    @Environment(AppState.self) private var app
    @Environment(\.accessibilityReduceMotion) private var still
    @State private var isIn = false

    var body: some View {
        let tools = Tool.offered(app)
        LazyVGrid(columns: Array(repeating: GridItem(.flexible(), spacing: 4), count: min(4, tools.count)), spacing: 8) {
            ForEach(Array(tools.enumerated()), id: \.element) { number, tool in
                button(tool)
                    .opacity(isIn ? 1 : 0).offset(y: isIn || still ? 0 : 18)
                    .animation(still ? nil : .smooth(duration: 0.32).delay(0.018 * Double(number)), value: isIn)
            }
        }
        .padding(12)
        .glassTile(.rect(cornerRadius: 32, style: .continuous))
        .padding(.horizontal, 12)
        .onAppear { isIn = true }
        .accessibilityElement(children: .contain).accessibilityIdentifier("tools")
    }

    private func button(_ tool: Tool) -> some View {
        let isOpen = app.isOpen(tool), count = tool == .inbox ? app.waiting : 0
        return Button { app.open(tool) } label: {
            VStack(spacing: 7) {
                Image(systemName: tool.symbol).font(.system(size: 20, weight: .medium))
                    .frame(width: 50, height: 50)
                    .foregroundStyle(isOpen ? Color.onGlow : .ink)
                    .background(isOpen ? Color.glow : .card.opacity(0.7), in: .circle)
                    .overlay(alignment: .topTrailing) { if count > 0 { CountBadge(count: count).offset(x: 5, y: -3) } }
                Text(tool.title).font(.caption2.weight(.medium)).lineLimit(1).minimumScaleFactor(0.8)
            }
            .foregroundStyle(.ink).frame(maxWidth: .infinity).padding(.vertical, 6).contentShape(.rect)
        }
        .buttonStyle(.plain).dynamicTypeSize(...DynamicTypeSize.xLarge)
        .accessibilityLabel(tool.title).accessibilityValue(count > 0 ? t("\(count) waiting", "\(count) offen") : "")
        .accessibilityAddTraits(isOpen ? .isSelected : []).accessibilityIdentifier("tool-\(tool.rawValue)")
        .accessibilityShowsLargeContentViewer { Label(tool.title, systemImage: tool.symbol) }
    }
}

struct CountBadge: View {
    let count: Int
    var body: some View {
        Text(count > 99 ? "99+" : "\(count)").font(.system(size: 11, weight: .bold)).monospacedDigit().foregroundStyle(.onGlow)
            .padding(.horizontal, 5).frame(minWidth: 18, minHeight: 18).background(Color.spark, in: .capsule)
    }
}
