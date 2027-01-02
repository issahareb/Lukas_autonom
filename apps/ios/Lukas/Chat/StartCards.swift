// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import LukasKit
import SwiftUI

/// One thing Lukas offers to do on the start page: an icon, what it is about, and one button.
struct StartCard: Identifiable, Equatable {
    enum Step: Hashable {
        case ask(String), open(Int, draft: String), inbox, job(LukasCloud.Job), goals

        // Jobs carry mutable display data. Equality still checks the full value.
        func hash(into hasher: inout Hasher) {
            switch self {
            case .ask(let prompt): hasher.combine(0); hasher.combine(prompt)
            case .open(let id, let draft): hasher.combine(1); hasher.combine(id); hasher.combine(draft)
            case .inbox: hasher.combine(2)
            case .job(let job): hasher.combine(3); hasher.combine(job.id)
            case .goals: hasher.combine(4)
            }
        }
    }
    enum Icon: String {
        case inbox = "tray"
        case alarm = "alarm"
        case talk = "bubble.left.and.bubble.right"
        case resume = "play.circle"
        case pulls = "arrow.triangle.branch"
        case project = "folder"
        case goal = "target"
        case mail = "envelope"
        case phone = "phone"
        case calendar = "calendar"
        case tasks = "checklist"
        case numbers = "chart.bar"
        case files = "doc.on.doc"
        case globe = "globe"
        case wand = "wand.and.stars"
        case post = "megaphone"
    }
    let icon: Icon
    let title: String
    let text: String
    let button: String
    let step: Step
    var id: String { icon.rawValue + title }
}

struct StartCardView: View {
    let card: StartCard
    var featured = false
    let action: () -> Void
    @Environment(\.dynamicTypeSize) private var type

    private var sendsPrompt: Bool {
        if case .ask = card.step { return true }
        return false
    }

    var body: some View {
        Button(action: action) {
            HStack(alignment: .top, spacing: 12) {
                if !type.isAccessibilitySize {
                    RowSymbol(name: card.icon.rawValue, color: featured ? .onGlow : .ink,
                              surface: featured ? .glow : .sunken)
                }
                VStack(alignment: .leading, spacing: 4) {
                    Text(card.title).font(.body.weight(.semibold))
                    if !card.text.isEmpty {
                        Text(card.text).font(.subheadline).foregroundStyle(.muted)
                            .lineLimit(type.isAccessibilitySize ? nil : 2)
                    }
                    if featured || sendsPrompt || type.isAccessibilitySize {
                        Text(card.button).font(.footnote.weight(.semibold)).foregroundStyle(.glowText)
                            .padding(.top, 4)
                    }
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                Image(systemName: sendsPrompt ? "arrow.up.right" : "chevron.forward").font(.footnote.weight(.medium))
                    .foregroundStyle(.muted).padding(.top, 4).accessibilityHidden(true)
            }
            .multilineTextAlignment(.leading).foregroundStyle(.ink)
            .padding(16).contentShape(.rect)
        }
        .buttonStyle(StartCardPress())
        // The entire card is one action. Its visible text must still be spoken
        // when the user has switched off VoiceOver hints.
        .accessibilityIdentifier(card.title)
        .accessibilityLabel(Text([card.title, card.text, card.button].filter { !$0.isEmpty }.joined(separator: "\n")))
        .accessibilityInputLabels([Text(card.title), Text(card.button)])
    }
}

private struct StartCardPress: ButtonStyle {
    func makeBody(configuration: Configuration) -> some View {
        configuration.label.opacity(configuration.isPressed ? 0.62 : 1).animation(.easeOut(duration: 0.13), value: configuration.isPressed)
    }
}

extension AppState {
    /// "Good morning" at the right time of the day.
    static func greeting(_ date: Date = .now) -> String {
        switch Calendar.current.component(.hour, from: date) {
        case 5..<11: t("Good morning", "Guten Morgen")
        case 11..<18: t("Good to see you", "Schön, dass du da bist")
        case 18..<23: t("Good evening", "Guten Abend")
        default: t("Still awake?", "Noch wach?")
        }
    }

    /// Reuse only this session's loaded work. An empty account has no feed.
    var startCards: [StartCard] {
        guard service != nil, !isSignedOut, !isLocked else { return [] }
        if isDemo { return Self.demoCards }
        if isHosted && (account?.isLoose != false || account?.guest != nil) { return [] }

        var cards: [StartCard] = []
        var shown = Set<Int>()
        if waiting > 0, inbox?.openApprovals.isEmpty == true {
            cards.append(StartCard(icon: .inbox, title: t("Check your inbox", "Posteingang prüfen"),
                                   text: waiting == 1 ? t("One new item", "Ein neuer Eintrag") : t("\(waiting) new items", "\(waiting) neue Einträge"),
                                   button: t("Open inbox", "Posteingang öffnen"), step: .inbox))
        }
        for job in jobs where job.news > 0 {
            guard let id = job.conversationId, shown.insert(id).inserted else { continue }
            cards.append(StartCard(icon: .alarm, title: job.title, text: t("Your result is ready", "Dein Ergebnis ist da"),
                                   button: t("Read result", "Ergebnis lesen"), step: .job(job)))
        }
        if let job = jobs.first(where: { ["failed", "missed", "budget", "asleep"].contains($0.state) && $0.news == 0 }) {
            cards.append(StartCard(icon: .tasks, title: job.title,
                                   text: t("The last run did not finish.", "Der letzte Lauf wurde nicht abgeschlossen."),
                                   button: t("Review schedule", "Zeitplan prüfen"), step: .goals))
        }

        let rows = conversations?.rows ?? []
        for row in rows where row.isUnread {
            guard shown.insert(row.id).inserted else { continue }
            cards.append(StartCard(icon: .talk, title: row.title, text: t("New answer", "Neue Antwort"),
                                   button: t("Read answer", "Antwort lesen"), step: .open(row.id, draft: "")))
        }

        // Preserve the server's ranking for interrupted work, connected tools
        // and active goals. A chat already covered by a result appears once.
        for hint in hints {
            guard let suggestion = Self.card(hint) else { continue }
            if let id = hint.conversationId, !shown.insert(id).inserted { continue }
            cards.append(suggestion)
        }
        if !isHosted && !hints.contains(where: { $0.kind == "goal" }), let goal = goals?.wished.first {
            cards.append(StartCard(icon: .goal, title: goal.title,
                                   text: t("Review progress on this goal.", "Fortschritt für dieses Ziel ansehen."),
                                   button: t("Open goals", "Ziele öffnen"), step: .goals))
        }

        // Keep pinned work at hand and let old, unpinned chats fall away.
        // Never fetch message bodies or call a model just to render Home.
        let cutoff = Date.now.addingTimeInterval(-14 * 86_400)
        let candidates = rows.filter {
            !$0.isRunning && !$0.isUnread && !shown.contains($0.id) && $0.id != chat?.conversationId &&
            ($0.pinned == true || $0.lastDate >= cutoff) &&
            !$0.title.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
        }
        let pinned = candidates.filter { $0.pinned == true }.max { $0.lastDate < $1.lastDate }
        let recent = candidates.filter { $0.pinned != true }.max { $0.lastDate < $1.lastDate }
        for row in [pinned, recent].compactMap({ $0 }) {
            cards.append(StartCard(icon: .talk, title: row.title,
                                   text: row.pinned == true ? t("Pinned conversation", "Angeheftetes Gespräch") : t("Continue conversation", "Gespräch fortsetzen"),
                                   button: t("Open conversation", "Gespräch öffnen"), step: .open(row.id, draft: "")))
        }
        return cards
    }

    private static func card(_ hint: StartHint) -> StartCard? {
        let name = hint.subject, count = hint.count ?? 0, detail = hint.detail ?? ""
        func card(_ icon: StartCard.Icon, _ title: String, _ text: String, _ button: String, _ prompt: String) -> StartCard {
            StartCard(icon: icon, title: title, text: text, button: button, step: hint.conversationId.map { .open($0, draft: prompt) } ?? .ask(prompt))
        }
        switch hint.kind {
        case "resume" where hint.conversationId != nil:
            // The server continues an interrupted task only for this wording (work-progress.ts).
            return card(.resume, t("This is not finished yet", "Das ist noch nicht fertig"), name, t("Go on", "Weitermachen"), t("Continue the interrupted task. Check the current state.", "Setze den unterbrochenen Auftrag fort. Prüfe den aktuellen Stand."))
        case "conversation" where hint.conversationId != nil:
            return card(.talk, t("Go on where we stopped", "Da weitermachen, wo wir waren"), name, t("Open conversation", "Gespräch öffnen"), "")
        case "pulls" where count > 0:
            let project = name.split(separator: "/").last.map(String.init) ?? name
            return card(.pulls, count == 1 ? t("One open pull request in \(project)", "Ein offener Pull Request in \(project)") : t("\(count) open pull requests in \(project)", "\(count) offene Pull Requests in \(project)"),
                        detail.isEmpty ? t("I look at what they change, what blocks them and which one comes next.", "Ich sehe nach, was sie ändern, was sie blockiert und welcher als Nächstes dran ist.") : t("The newest: \(detail)", "Der neueste: \(detail)"),
                        t("Check them", "Jetzt prüfen"),
                        t("Look at the open pull requests in \(name). What do they change, what blocks them, and which one comes next?", "Schau dir die offenen Pull Requests in \(name) an. Was ändern sie, was blockiert sie, und welcher ist als Nächstes dran?"))
        case "repository":
            let project = name.split(separator: "/").last.map(String.init) ?? name
            return card(.project, t("What is new in \(project)", "Neues in \(project)"), t("I sum up the latest changes and suggest the next step.", "Ich fasse die letzten Änderungen zusammen und schlage den nächsten Schritt vor."), t("Show me", "Zeig es mir"),
                        t("What changed last in \(name), and what is the next sensible step?", "Was hat sich in \(name) zuletzt geändert, und was ist der nächste sinnvolle Schritt?"))
        case "goal":
            return card(.goal, name, detail.isEmpty ? t("I name the next step that brings you closer.", "Ich nenne dir den nächsten Schritt, der dich weiterbringt.") : detail, t("Next step", "Nächster Schritt"),
                        t("What is the next concrete step for my goal “\(name)”?", "Was ist der nächste konkrete Schritt für mein Ziel „\(name)“?"))
        case "mail" where count > 0:
            return card(.mail, count == 1 ? t("One unread email", "Eine ungelesene E-Mail") : t("\(count) unread emails", "\(count) ungelesene E-Mails"),
                        t("Find out which messages need a reply.", "Welche brauchen eine Antwort?"),
                        t("Review", "Durchsehen"),
                        t("Summarize my unread emails. Do not send anything.", "Fasse meine ungelesenen E-Mails zusammen. Sende nichts."))
        case "mail" where hint.count == nil:
            return card(.mail, t("Sum up your e-mails", "Deine E-Mails zusammenfassen"), t("I read what is new and tell you what needs an answer. Nothing is sent.", "Ich lese, was neu ist, und sage dir, was eine Antwort braucht. Gesendet wird nichts."), t("Read e-mails", "E-Mails lesen"),
                        t("Sum up my new e-mails and tell me what needs an answer. Send nothing yet.", "Fasse meine neuen E-Mails zusammen und sag mir, was eine Antwort braucht. Sende noch nichts."))
        case "calls" where count > 0:
            return card(.phone, count == 1 ? t("One new phone request", "Eine neue Telefonanfrage") : t("\(count) new phone requests", "\(count) neue Telefonanfragen"), t("I tell you what it is about and whom to call back first.", "Ich sage dir, worum es geht und wen du zuerst zurückrufst."), t("Sum up", "Zusammenfassen"),
                        t("Sum up the new phone requests and tell me whom I should call back first.", "Fasse die neuen Telefonanfragen zusammen und sag mir, wen ich zuerst zurückrufen sollte."))
        case "connection":
            switch hint.purpose {
            case "calendar":
                return card(.calendar, t("Your week at a glance", "Deine Woche auf einen Blick"), t("I look into \(name) and tell you what to prepare.", "Ich sehe in \(name) nach und sage dir, was du vorbereiten solltest."), t("Show my week", "Woche ansehen"),
                            t("Which appointments are in \(name) this week, and what should I prepare?", "Welche Termine stehen diese Woche in \(name) an, und was sollte ich vorbereiten?"))
            case "mail":
                return card(.mail, t("What needs an answer?", "Was braucht eine Antwort?"), t("I go through the new messages in \(name). Nothing is sent.", "Ich gehe die neuen Nachrichten in \(name) durch. Gesendet wird nichts."), t("Read messages", "Nachrichten lesen"),
                            t("Sum up the new messages from \(name) and tell me what needs an answer. Send nothing yet.", "Fasse die neuen Nachrichten aus \(name) zusammen und sag mir, was eine Antwort braucht. Sende noch nichts."))
            case "tasks":
                return card(.tasks, t("Where to begin?", "Womit anfangen?"), t("I sort your open tasks in \(name) by what matters.", "Ich sortiere deine offenen Aufgaben in \(name) nach Wichtigkeit."), t("Sort tasks", "Aufgaben sortieren"),
                            t("Which tasks are open in \(name), and where should I begin?", "Welche Aufgaben sind in \(name) offen, und womit sollte ich anfangen?"))
            case "numbers":
                return card(.numbers, t("Your numbers today", "Deine Zahlen heute"), t("I look into \(name) and tell you what stands out.", "Ich sehe in \(name) nach und sage dir, was auffällt."), t("Check numbers", "Zahlen ansehen"),
                            t("What do the current numbers from \(name) show, and what stands out?", "Was zeigen die aktuellen Zahlen aus \(name), und was fällt daran auf?"))
            case "files":
                return card(.files, t("New in your files", "Neu in deinen Dateien"), t("I tell you what changed last in \(name).", "Ich sage dir, was sich in \(name) zuletzt geändert hat."), t("Have a look", "Nachsehen"), t("What changed last in \(name)?", "Was wurde in \(name) zuletzt geändert?"))
            default: return nil
            }
        default: return nil
        }
    }

    private static var demoCards: [StartCard] {
        let icons: [String: StartCard.Icon] = ["megaphone": .post, "phone": .phone, "globe": .globe]
        return DemoLukas.orders(language: AppLanguage.code).map { order in
            StartCard(icon: icons[order.symbol] ?? .wand, title: order.title ?? order.text,
                      text: order.title == nil ? t("He speaks on the phone himself, after your yes.", "Er telefoniert selbst, sobald du zustimmst.") : order.text, button: t("Watch him do it", "Zusehen"), step: .ask(order.text))
        }
    }
}
