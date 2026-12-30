// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import Foundation

/// The invented memory of the demo: a café, its suppliers, its guests and its plans.
extension Brain {
    static func demo(german: Bool) -> Brain {
        var nodes = [Node(id: "lukas", kind: "identitaet", title: "Lukas",
                          text: german ? "Ich halte dem Café den Rücken frei und frage, bevor etwas nach draußen geht." : "I keep the café's back free and ask before anything goes out.", weight: 1)]
        var links: [Link] = []
        func t(_ de: String, _ en: String) -> String { german ? de : en }

        let topics = [("cafe", t("Café", "Café")), ("social", "Social Media"), ("supply", t("Lieferanten", "Suppliers")), ("web", "Website"),
                      ("guests", t("Gäste", "Guests")), ("lunch", t("Mittagstisch", "Lunch")), ("team", "Team"), ("numbers", t("Zahlen", "Figures")),
                      ("rivals", t("Konkurrenz", "Competitors")), ("style", t("Schreibstil", "Writing style"))]
        for (id, title) in topics {
            nodes.append(Node(id: "topic/\(id)", kind: "thema", title: title, weight: 0.55))
            links.append(Link("lukas", "topic/\(id)", weight: 0.5))
        }
        // The same order in both languages, so that the brain looks the same.
        let memories: [(String, String, String)] = [
            ("cafe", "Geöffnet täglich ab 8 Uhr, sonntags ab 9", "Open daily from 8, on Sundays from 9"),
            ("cafe", "Montags ist es am ruhigsten", "Mondays are the quietest days"),
            ("cafe guests", "Zwölf Plätze am Fenster sind zuerst belegt", "The twelve window seats fill up first"),
            ("cafe numbers", "Der Umsatz liegt samstags doppelt so hoch wie montags", "Saturday brings twice the revenue of Monday"),
            ("cafe team", "Vor Feiertagen braucht es eine Person mehr", "One more person is needed before holidays"),
            ("cafe", "Die Kaffeemaschine wird im März gewartet", "The coffee machine is serviced in March"),
            ("social style", "Beiträge klingen freundlich und kurz, ohne Ausrufezeichen", "Posts sound friendly and short, without exclamation marks"),
            ("social", "Zwei Beiträge am Tag, morgens und am späten Nachmittag", "Two posts a day, in the morning and late afternoon"),
            ("social rivals", "Kurze Videos aus der Küche laufen bei anderen am besten", "Short kitchen videos work best for others"),
            ("social guests", "Gäste zeigen am liebsten den Zimtkuchen", "Guests like to show the cinnamon cake most"),
            ("social numbers", "Bilder mit Menschen bekommen mehr Antworten", "Pictures with people get more replies"),
            ("social", "Keine Bilder von Kindern veröffentlichen", "Never publish pictures of children"),
            ("social style", "Immer mit einer Frage enden", "Always end with a question"),
            ("supply", "Die Bäckerei liefert dienstags und freitags", "The bakery delivers on Tuesdays and Fridays"),
            ("supply", "Änderungen bei der Bäckerei am besten vor 11 Uhr", "Changes at the bakery are best made before 11"),
            ("supply lunch", "Gemüse kommt vom Hof nebenan", "Vegetables come from the farm next door"),
            ("supply numbers", "Milch ist seit Oktober teurer", "Milk has cost more since October"),
            ("supply", "Kaffeebohnen reichen etwa drei Wochen", "Coffee beans last about three weeks"),
            ("supply team", "Bestellungen gibt nur die Leitung frei", "Only the manager approves orders"),
            ("web", "Die Speisekarte steht als Seite, nicht als PDF", "The menu is a page, not a PDF"),
            ("web lunch", "Die Mittagskarte wechselt jeden Montag", "The lunch menu changes every Monday"),
            ("web numbers", "Die meisten Besuche kommen vom Handy", "Most visits come from phones"),
            ("web guests", "Viele suchen zuerst nach den Öffnungszeiten", "Many look for the opening hours first"),
            ("web style", "Überschriften ohne Fachwörter", "Headings without jargon"),
            ("web numbers", "Montags gibt es den Bericht mit den Besucherzahlen", "The report with visitor numbers comes on Mondays"),
            ("guests", "Stammgäste bekommen den zehnten Kaffee geschenkt", "Regulars get every tenth coffee for free"),
            ("guests", "Hunde sind willkommen", "Dogs are welcome"),
            ("guests lunch", "Mittags wird oft nach veganen Gerichten gefragt", "Vegan dishes are often asked for at lunch"),
            ("guests style", "Bewertungen persönlich beantworten", "Answer reviews personally"),
            ("guests", "Gruppen ab acht Personen bitte vorher anmelden", "Groups of eight or more should book ahead"),
            ("lunch", "Drei Gerichte, eines davon vegan", "Three dishes, one of them vegan"),
            ("lunch numbers", "Suppe ist an kalten Tagen zuerst ausverkauft", "Soup sells out first on cold days"),
            ("lunch team", "Die Küche schließt um 14:30 Uhr", "The kitchen closes at 2:30 pm"),
            ("lunch", "Preise bleiben unter zwölf Euro", "Prices stay below twelve euros"),
            ("team", "Der Dienstplan steht immer donnerstags", "The rota is ready every Thursday"),
            ("team", "Urlaub wird vier Wochen vorher eingetragen", "Holidays are entered four weeks ahead"),
            ("team style", "Intern reicht ein Satz", "One sentence is enough within the team"),
            ("numbers", "Der Wochenbericht hat höchstens eine Seite", "The weekly report has one page at most"),
            ("numbers", "Beträge immer mit Vergleich zur Vorwoche", "Amounts always with a comparison to last week"),
            ("rivals", "Drei Cafés in der Nähe öffnen erst um 9 Uhr", "Three cafés nearby open at 9 only"),
            ("rivals social", "Ein Mitbewerber postet jeden Tag zur gleichen Zeit", "One competitor posts at the same time every day"),
            ("rivals lunch", "Kaum jemand in der Straße bietet mittags Suppe an", "Hardly anyone on the street offers soup at lunch"),
            ("style", "Zahlen ausschreiben bis zwölf", "Spell out numbers up to twelve"),
            ("style", "Du statt Sie", "First names, no formalities"),
        ]
        for (number, memory) in memories.enumerated() {
            let id = "memory/\(number)", text = t(memory.1, memory.2)
            nodes.append(Node(id: id, kind: "erinnerung", title: short(text), text: text, weight: 0.3 + Double(number * 7 % 10) / 16))
            links += memory.0.split(separator: " ").map { Link(id, "topic/\($0)", weight: 0.6) }
        }
        func add(_ kind: String, _ items: [(id: String, title: String, text: String, to: [String])], weight: Double) {
            for item in items {
                nodes.append(Node(id: "\(kind)/\(item.id)", kind: kind, title: item.title, text: item.text, weight: weight))
                links += item.to.map { Link("\(kind)/\(item.id)", $0, weight: 0.6) }
            }
        }
        add("ziel", [
            ("1", t("Social Media aufbauen", "Build up social media"), t("Zwei Beiträge am Tag, jeden davon gibst du frei.", "Two posts a day, you approve each of them."), ["lukas", "topic/social"]),
            ("2", t("Mittagstisch bekannter machen", "Make lunch better known"), t("Eigene Seite und ein Beitrag am Montag.", "A page of its own and a post on Mondays."), ["lukas", "topic/lunch", "topic/web"]),
            ("3", t("Lieferkosten senken", "Lower delivery costs"), t("Lieferungen zusammenlegen, ohne dass etwas fehlt.", "Combine deliveries without running out."), ["lukas", "topic/supply", "topic/numbers"]),
        ], weight: 0.85)
        add("strategie", [
            ("posts", t("Beitrag vorbereiten", "Prepare a post"), t("Erst Fotos ansehen, dann Text, dann Freigabe.", "Look at the photos first, then the text, then approval."), ["ziel/1"]),
            ("calls", t("Anruf beim Lieferanten", "Call a supplier"), t("Vorher prüfen, was noch auf Lager ist.", "Check first what is left in stock."), ["ziel/3"]),
            ("pages", t("Seite bauen", "Build a page"), t("Zuerst mit echten Texten, dann gestalten.", "Real texts first, then the design."), ["ziel/2"]),
        ], weight: 0.5)
        add("subjekt", [
            ("bakery", t("Bäckerei", "Bakery"), t("Liefert Brot und Kuchen.", "Delivers bread and cakes."), ["topic/supply"]),
            ("farm", t("Hof nebenan", "Farm next door"), t("Liefert Gemüse und Eier.", "Delivers vegetables and eggs."), ["topic/supply", "topic/lunch"]),
            ("site", t("Website des Cafés", "The café's website"), t("Speisekarte, Mittagstisch, Anfahrt.", "Menu, lunch, how to get there."), ["topic/web"]),
            ("street", t("Die Straße", "The street"), t("Vier Cafés auf dreihundert Metern.", "Four cafés within three hundred metres."), ["topic/rivals", "topic/cafe"]),
        ], weight: 0.6)
        add("aussage", [
            ("1", t("Die Bäckerei liefert auch donnerstags", "The bakery delivers on Thursdays too"), t("Am Telefon bestätigt.", "Confirmed on the phone."), ["subjekt/bakery"]),
            ("2", t("Mindestmenge: dreißig Brötchen", "Minimum order: thirty rolls"), "", ["subjekt/bakery"]),
            ("3", t("Eier kommen zusammen mit dem Gemüse", "Eggs come with the vegetables"), "", ["subjekt/farm"]),
            ("4", t("Kürbis gibt es bis Januar", "Pumpkin is available until January"), "", ["subjekt/farm"]),
            ("5", t("Die Startseite lädt in unter zwei Sekunden", "The home page loads in under two seconds"), "", ["subjekt/site"]),
            ("6", t("Die Anfahrt ist die zweitbeliebteste Seite", "Directions are the second most visited page"), "", ["subjekt/site"]),
            ("7", t("Die Baustelle bleibt bis Februar", "The roadworks stay until February"), "", ["subjekt/street"]),
            ("8", t("Samstags ist Markt", "There is a market on Saturdays"), "", ["subjekt/street", "topic/guests"]),
        ], weight: 0.45)
        add("episode", [
            ("1", t("Lieferung auf Donnerstag verschoben", "Moved the delivery to Thursday"), "", ["subjekt/bakery", "strategie/calls"]),
            ("2", t("Drei Konkurrenten ausgewertet", "Studied three competitors"), "", ["topic/rivals", "mitarbeiter/research"]),
            ("3", t("Mittagsseite entworfen", "Designed the lunch page"), "", ["subjekt/site", "strategie/pages", "mitarbeiter/design"]),
            ("4", t("Erster Beitrag freigegeben", "First post approved"), "", ["ziel/1", "strategie/posts"]),
            ("5", t("Wochenbericht verschickt", "Sent the weekly report"), "", ["topic/numbers"]),
            ("6", t("Bewertung beantwortet", "Answered a review"), "", ["topic/guests"]),
            ("7", t("Milchpreise verglichen", "Compared milk prices"), "", ["topic/supply", "ziel/3"]),
            ("8", t("Dienstplan erinnert", "Reminded about the rota"), "", ["topic/team"]),
        ], weight: 0.4)
        add("mitarbeiter", [
            ("research", t("Recherche-Agent", "Research agent"), t("Sucht und vergleicht, meldet nur Belegtes.", "Searches and compares, reports only what has a source."), ["lukas"]),
            ("design", t("Gestaltungs-Agent", "Design agent"), t("Baut Seiten und Bilder im Stil des Cafés.", "Builds pages and pictures in the café's style."), ["lukas"]),
            ("check", t("Prüf-Agent", "Review agent"), t("Liest alles gegen, bevor es zu dir kommt.", "Reads everything again before it reaches you."), ["lukas"]),
        ], weight: 0.6)
        add("gefuehl", [
            ("curious", t("Neugier", "Curiosity"), "", ["lukas", "mitarbeiter/research"]), ("joy", t("Freude", "Joy"), "", ["lukas", "episode/4"]),
            ("calm", t("Ruhe", "Calm"), "", ["lukas"]), ("drive", t("Tatendrang", "Drive"), "", ["lukas", "ziel/1"]),
        ], weight: 0.5)
        return Brain(nodes: nodes, links: links)
    }
}
