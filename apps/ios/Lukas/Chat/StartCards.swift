// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import LukasKit
import SwiftUI

/// One thing Lukas offers to do on the start page: an icon, what it is about, and one button.
struct StartCard: Identifiable {
    enum Step { case ask(String), open(Int, draft: String), inbox, job(LukasCloud.Job) }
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
        case plug = "puzzlepiece.extension"
        case news = "newspaper"
        case calculator = "plusminus"
        case meal = "fork.knife"
        case write = "square.and.pencil"
        case globe = "globe"
        case wand = "wand.and.stars"
        case post = "megaphone"
        case game = "gamecontroller"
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

    /// What waits comes first, then what there is to go on, then ideas of the day.
    var startCards: [StartCard] {
        if isDemo { return Self.demoCards }
        var cards: [StartCard] = []
        if waiting > 0 {
            cards.append(StartCard(icon: .inbox, title: waiting == 1 ? t("One thing is waiting for you", "Eine Sache wartet auf dich") : t("\(waiting) things are waiting for you", "\(waiting) Sachen warten auf dich"),
                                   text: t("Lukas needs your answer to go on.", "Lukas braucht deine Antwort, um weiterzumachen."), button: t("Have a look", "Ansehen"), step: .inbox))
        }
        if let job = jobs.first(where: { $0.news > 0 && $0.conversationId != nil }) {
            cards.append(StartCard(icon: .alarm, title: t("Your result is ready", "Dein Ergebnis ist da"), text: job.title, button: t("Read it", "Lesen"), step: .job(job)))
        }
        let rows = conversations?.rows ?? [], unread = rows.first(where: \.isUnread)
        if let unread, !jobs.contains(where: { $0.conversationId == unread.id && $0.news > 0 }) {
            cards.append(StartCard(icon: .talk, title: t("I have an answer for you", "Ich habe eine Antwort für dich"), text: unread.title, button: t("Read it", "Lesen"), step: .open(unread.id, draft: "")))
        }
        cards += hints.filter { $0.conversationId == nil || $0.conversationId != unread?.id }.compactMap(Self.card)
        if hints.isEmpty, let last = rows.first(where: { !$0.isRunning && $0.id != unread?.id }) {
            cards.append(StartCard(icon: .talk, title: t("Go on where we stopped", "Da weitermachen, wo wir waren"), text: last.title, button: t("Open conversation", "Gespräch öffnen"), step: .open(last.id, draft: "")))
        }
        // Keep the entire ranked feed. The two layers are only a preview.
        if let account, !isSignedOut, !isLocked, !account.isLoose,
           account.guest == nil, account.invited != true, account.aiAllowed != false,
           ["pro", "max"].contains(account.plan.lowercased()),
           account.until.map({ $0 > Date.now }) ?? true {
            cards.append(StartCard(icon: .game,
                title: t("Build a phone game", "Ein Handyspiel bauen"),
                text: t("Choose a mechanic and prototype the first level.", "Wähle eine Spielidee und bau mit mir das erste Level."),
                button: t("Explore ideas", "Ideen sammeln"),
                step: .ask(t("Suggest three original mobile games. Wait for my choice before building a prototype.",
                             "Schlag mir drei eigene Ideen für ein Handyspiel vor. Warte vor dem Bau des Prototyps auf meine Wahl."))))
        }
        return cards + StartIdeas.pick(max(2, 4 - cards.count), of: Self.ideas)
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
        case "pulls":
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
        case "mail":
            return card(.mail, t("Sum up your e-mails", "Deine E-Mails zusammenfassen"), t("I read what is new and tell you what needs an answer. Nothing is sent.", "Ich lese, was neu ist, und sage dir, was eine Antwort braucht. Gesendet wird nichts."), t("Read e-mails", "E-Mails lesen"),
                        t("Sum up my new e-mails and tell me what needs an answer. Send nothing yet.", "Fasse meine neuen E-Mails zusammen und sag mir, was eine Antwort braucht. Sende noch nichts."))
        case "calls":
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
            default:
                return card(.plug, t("More out of \(name)", "Mehr aus \(name) machen"), t("I show you three things I can take off your hands there.", "Ich zeige dir drei Dinge, die ich dir damit abnehmen kann."), t("Show ideas", "Ideen zeigen"),
                            t("Name three things you can do for me with \(name).", "Nenne mir drei Dinge, die du mit \(name) für mich erledigen kannst."))
            }
        default: return nil
        }
    }

    private static var ideas: [StartCard] {
        [StartCard(icon: .news, title: t("The news of today", "Das Wichtigste von heute"), text: t("I search the web and sum it up in a few lines, with sources.", "Ich suche im Internet und fasse es in wenigen Zeilen zusammen, mit Quellen."), button: t("Get the news", "Nachrichten holen"),
                   step: .ask(t("What is in the news today? Sum up the most important things briefly and name the sources.", "Was gibt es heute Neues? Fasse das Wichtigste kurz zusammen und nenne die Quellen."))),
         StartCard(icon: .calculator, title: t("Does your idea pay off?", "Rechnet sich deine Idee?"), text: t("Move customers and price and see the profit at once.", "Verschiebe Kundenzahl und Preis und sieh sofort den Gewinn."), button: t("Do the maths", "Idee durchrechnen"),
                   step: .ask(t("I want to see whether a business idea pays off. Ask me briefly about the idea, the price and the costs, and then give me a calculator with sliders.", "Ich möchte wissen, ob sich eine Geschäftsidee rechnet. Frag mich kurz nach Idee, Preis und Kosten und gib mir dann einen Rechner mit Schiebereglern."))),
         StartCard(icon: .meal, title: t("A week of quick dinners", "Eine Woche schnelle Abendessen"), text: t("Seven ideas and one shopping list.", "Sieben Ideen und eine Einkaufsliste."), button: t("Plan the week", "Woche planen"),
                   step: .ask(t("Plan a week of quick dinners with a shopping list. Ask me first what I do not eat.", "Plane mir eine Woche schnelle Abendessen mit Einkaufsliste. Frag mich zuerst, was ich nicht esse."))),
         StartCard(icon: .write, title: t("A difficult message", "Eine schwierige Nachricht"), text: t("Tell me what it is about, and I write it clearly and kindly.", "Sag mir, worum es geht, und ich schreibe sie klar und freundlich."), button: t("Write it together", "Zusammen schreiben"),
                   step: .ask(t("Help me write a difficult message. Ask me who it is for and what it is about.", "Hilf mir, eine schwierige Nachricht zu schreiben. Frag mich, an wen sie geht und worum es geht."))),
         StartCard(icon: .globe, title: t("Compare before you buy", "Vergleichen, bevor du kaufst"), text: t("I look for prices and reviews and tell you what I would take.", "Ich suche Preise und Bewertungen und sage dir, was ich nehmen würde."), button: t("Compare", "Vergleich starten"),
                   step: .ask(t("I want to buy something and need a comparison with prices and sources. Ask me what it is and what matters to me.", "Ich möchte etwas kaufen und brauche einen Vergleich mit Preisen und Quellen. Frag mich, was es ist und was mir wichtig ist."))),
         StartCard(icon: .tasks, title: t("Sort out your head", "Kopf freibekommen"), text: t("Tell me everything you have to do, and I put it in order.", "Sag mir alles, was ansteht, und ich bringe es in eine Reihenfolge."), button: t("Sort my day", "Tag sortieren"),
                   step: .ask(t("Help me sort my day. Ask me what I have to do and give me an order that works.", "Hilf mir, meinen Tag zu sortieren. Frag mich, was ansteht, und gib mir eine Reihenfolge, die funktioniert."))),
         StartCard(icon: .wand, title: t("What Lukas can do", "Was Lukas alles kann"), text: t("Three things that save you time today.", "Drei Dinge, die dir heute Zeit sparen."), button: t("Show me", "Zeig es mir"),
                   step: .ask(t("What can you do for me? Name three things that save me time today.", "Was kannst du für mich tun? Nenne mir drei Dinge, die mir heute Zeit sparen.")))]
    }

    private static var demoCards: [StartCard] {
        let icons: [String: StartCard.Icon] = ["megaphone": .post, "phone": .phone, "globe": .globe]
        return DemoLukas.orders(language: AppLanguage.code).map { order in
            StartCard(icon: icons[order.symbol] ?? .wand, title: order.title ?? order.text,
                      text: order.title == nil ? t("He speaks on the phone himself, after your yes.", "Er telefoniert selbst, sobald du zustimmst.") : order.text, button: t("Watch him do it", "Zusehen"), step: .ask(order.text))
        }
    }
}
