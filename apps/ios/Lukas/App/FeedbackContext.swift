// SPDX-License-Identifier: AGPL-3.0-only
import LukasKit
import SwiftUI
import UIKit

enum FeedbackScreen: String {
    case home, chat, goals, jobs, inbox, memory, skills, lukas, settings, tools, history, plans, brain, voice, suggestions, models, workspace, mail, appearance, diagnostics, operatorPanel, comparison, files, invites, provider, phone, studio, code, agents, plugins, wallet, numbers, knowledge, search, report, browser, feedbackInbox
    var label: String {
        switch self {
        case .home: t("Home", "Start")
        case .chat: t("Chat", "Chat")
        case .goals: t("Goals", "Ziele")
        case .jobs: t("Jobs", "Aufträge")
        case .inbox: t("Inbox", "Posteingang")
        case .memory: t("Memory", "Gedächtnis")
        case .skills: t("Skills", "Skills")
        case .lukas: t("Lukas", "Lukas")
        case .settings: t("Settings", "Einstellungen")
        case .tools: t("Tools", "Werkzeuge")
        case .history: t("Conversations", "Chatliste")
        case .plans: t("Plans", "Tarife")
        case .brain: t("Knowledge", "Wissen")
        case .voice: t("Voice", "Sprache")
        case .suggestions: t("Suggestions", "Vorschläge")
        case .models: t("Models", "Modellauswahl")
        case .workspace: t("Workspace", "Arbeitsbereich")
        case .mail: t("Mailbox", "Postfach")
        case .appearance: t("Appearance", "Erscheinungsbild")
        case .diagnostics: t("Diagnostics", "Diagnose")
        case .operatorPanel: t("Operator analytics", "Betreiberanalyse")
        case .comparison: t("Subscriptions", "Abo-Vergleich")
        case .files: t("Files", "Dateien")
        case .invites: t("Invitations", "Einladungen")
        case .provider: t("AI providers", "KI-Anbieter")
        case .phone: t("Phone", "Telefon")
        case .studio: t("Studio", "Studio")
        case .code: t("Code", "Code")
        case .agents: t("Agents", "Agenten")
        case .plugins: t("Plugins", "Plugins")
        case .wallet: t("Wallet", "Wallet")
        case .numbers: t("Metrics", "Kennzahlen")
        case .knowledge: t("Knowledge", "Wissen")
        case .search: t("Search", "Suche")
        case .report: t("Report answer", "Antwort melden")
        case .browser: t("Browser", "Browser")
        case .feedbackInbox: t("Feedback inbox", "Feedback-Eingang")
        }
    }
}

enum FeedbackAction: String {
    case navigate, newChat, openChat, send, stop, followup, upload, removeFile, chooseModel, modelChanged, voice, tools, history, suggestions, work, approval, rating, colour, reset, comparison, job, retry, attach, deleteChat, share, plans
    var label: String {
        switch self {
        case .navigate: t("Opened screen", "Ansicht geöffnet")
        case .newChat: t("New chat", "Neuen Chat geöffnet")
        case .openChat: t("Opened conversation", "Chat geöffnet")
        case .send: t("Sent message", "Nachricht abgeschickt")
        case .stop: t("Requested stop", "Stopp angefordert")
        case .followup: t("Added follow-up", "Nachricht ergänzt")
        case .upload: t("Started upload", "Upload gestartet")
        case .removeFile: t("Removed attachment", "Anhang entfernt")
        case .chooseModel: t("Opened model picker", "Modellauswahl geöffnet")
        case .modelChanged: t("Changed model", "Modell gewechselt")
        case .voice: t("Opened voice mode", "Sprachmodus geöffnet")
        case .tools: t("Opened tools", "Werkzeuge geöffnet")
        case .history: t("Opened chat list", "Chatliste geöffnet")
        case .suggestions: t("Opened suggestions", "Vorschläge geöffnet")
        case .work: t("Opened workspace", "Arbeitsbereich geöffnet")
        case .approval: t("Submitted decision", "Entscheidung abgegeben")
        case .rating: t("Rated an answer", "Antwort bewertet")
        case .colour: t("Changed colour", "Farbe geändert")
        case .reset: t("Reset allowance", "Kontingent zurückgesetzt")
        case .comparison: t("Sent comparison", "Abo-Vergleich gesendet")
        case .job: t("Opened job", "Auftrag geöffnet")
        case .retry: t("Retried", "Erneut versucht")
        case .attach: t("Opened attachment menu", "Anhangmenü geöffnet")
        case .deleteChat: t("Deleted chat", "Chat gelöscht")
        case .share: t("Opened file", "Datei geöffnet")
        case .plans: t("Opened plans", "Tarife geöffnet")
        }
    }
}

@MainActor
final class FeedbackContext {
    // Only the most recent explicit action in the current session, never its arguments.
    private weak var session: HTTPLukas?
    private var last: (FeedbackAction, TimeInterval)?
    private var pages: [(UUID, FeedbackScreen, AppState.Tab)] = []
    private var now: TimeInterval { ProcessInfo.processInfo.systemUptime }

    func clear() { session = nil; pages = []; last = nil }
    func mark(_ event: FeedbackAction, in app: AppState) {
        guard let api = app.service as? HTTPLukas, !app.isLocked, !app.isSignedOut else { return }
        if session !== api { clear(); session = api }
        last = (event, now)
    }

    func enter(_ id: UUID, _ screen: FeedbackScreen, _ app: AppState) {
        let action: FeedbackAction = switch screen {
        case .voice: .voice
        case .models: .chooseModel
        case .workspace: .work
        default: .navigate
        }
        mark(action, in: app)
        leave(id)
        pages.append((id, screen, app.tab))
    }
    func leave(_ id: UUID) { pages.removeAll { $0.0 == id } }

    func snapshot(_ app: AppState) -> (FeedbackScreen, FeedbackAction?) {
        let recent = session === (app.service as? HTTPLukas) && now - (last?.1 ?? -1000) < 120 ? last?.0 : nil
        if app.showsPlans { return (.plans, recent) }
        if app.showsSuggestions { return (.suggestions, recent) }
        if app.showsTools { return (.tools, recent) }
        if app.voice != nil { return (.voice, recent) }
        if app.brain.entry != nil { return (.brain, recent) }
        if app.showsChats { return (.history, recent) }
        if session === (app.service as? HTTPLukas), let page = pages.last(where: { $0.2 == app.tab }) {
            return (page.1, recent)
        }
        let screen: FeedbackScreen = switch app.tab {
        case .chat: app.chat?.showsBento == true ? .home : .chat
        case .goals: app.isHosted ? .jobs : .goals
        case .settings: .settings
        case .inbox: .inbox
        case .skills: .skills
        case .memory: .memory
        case .lukas: .lukas
        case .web: FeedbackScreen(rawValue: app.webTool.rawValue) ?? .browser
        }
        return (screen, recent)
    }
}

private struct FeedbackPageTag: ViewModifier {
    @Environment(AppState.self) private var app
    let screen: FeedbackScreen
    @State private var key = UUID()
    func body(content: Content) -> some View {
        content.onAppear { app.feedback.enter(key, screen, app) }
            .onDisappear { app.feedback.leave(key) }
    }
}
extension View {
    func feedbackPage(_ screen: FeedbackScreen) -> some View { modifier(FeedbackPageTag(screen: screen)) }
}
