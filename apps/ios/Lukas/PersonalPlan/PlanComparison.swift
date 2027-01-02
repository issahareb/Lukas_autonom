// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
#if DEBUG && LUKAS_PLAN_COMPARISON
import Foundation
import SwiftUI
import UIKit

/// Both apps get exactly the same German text. Only the draft leaves this sheet.
struct PlanComparison: View {
    let loadPrompt: (String) -> Bool
    @State private var unavailable = false
    @Environment(\.dismiss) private var dismiss
    @State private var selected = 0
    @State private var showAnswer = false
    @State private var copied = false

    static func number(for text:String) -> Int? {
        examples.firstIndex(where:{ $0.prompt == text }).map { $0 + 1 }
    }

    private struct Example {
        let name: String
        let prompt: String
        let answer: String
    }

    private static let examples = [
        Example(
            name: t("Monthly budget", "Monatsbudget"),
            prompt: "Von 1.000 Kunden kosten 30 % monatlich je 16 € für KI, alle übrigen je 4 €. Hosting kostet zusätzlich 1 € pro Kunde. Berechne die monatlichen Gesamtkosten, den Schnitt pro Kunde und die Abweichung vom Gesamtbudget bei 8 € Zielkosten pro Kunde. Wie viele Intensivnutzer sind bei gleicher Kundenzahl maximal möglich? Zeige den Rechenweg.",
            answer: t("Show the calculation. Total €8,600, average €8.60, €600 over budget. At most 250 heavy users, since 5,000 + 12 × 250 = 8,000.",
                      "Mit Rechenweg. 8.600 € gesamt, 8,60 € pro Kunde, 600 € über Budget. Höchstens 250 Intensivnutzer, denn 5.000 + 12 × 250 = 8.000.")
        ),
        Example(
            name: t("TypeScript", "TypeScript"),
            prompt: #"Schreibe nur TypeScript. Implementiere firstIds(ids: readonly string[]): string[] ohne Bibliotheken. Entferne äußere Leerzeichen, nutze Kleinschreibung, überspringe leere IDs und behalte pro ID nur das erste Vorkommen in ursprünglicher Reihenfolge. Ändere die Eingabe nicht. Die Laufzeit soll im Mittel linear in der Eingabegröße sein."#,
            answer: t(#"Correct signature, no mutation or dependencies, linear on average. [] returns [] and [" B ", "a", "b", " ", "A", "C"] returns ["b", "a", "c"]."#,
                      #"Korrekte Signatur, keine Mutation oder Abhängigkeiten, im Mittel linear. [] ergibt [] und [" B ", "a", "b", " ", "A", "C"] ergibt ["b", "a", "c"]."#)
        ),
        Example(
            name: t("Email draft", "E-Mail-Entwurf"),
            prompt: "Entwirf eine deutsche E-Mail an Frau Roth in Sie-Form. Bitte um Verschiebung des Termins vom 3. März um 10 Uhr auf den 4. März um 11.30 Uhr und bitte um Bestätigung. Erfinde keinen Grund. Schreibe nur Betreff, Anrede, genau zwei Sätze im Haupttext und einen Gruß von Alex.",
            answer: t("Subject, formal greeting to Ms Roth, exactly two body sentences and Alex’s sign-off. Both dates and times, a request to reschedule and confirm, no invented reason.",
                      "Betreff, förmliche Anrede an Frau Roth, genau zwei Sätze im Haupttext und Gruß von Alex. Beide Daten und Uhrzeiten, Bitte um Verschiebung und Bestätigung, kein erfundener Grund.")
        ),
        Example(
            name: t("Extract data", "Daten extrahieren"),
            prompt: "Gib ausschließlich ein JSON-Objekt mit den Schlüsseln id, datum, cent und bezahltAm aus. Verwende ISO-Daten im Format JJJJ-MM-TT, einen ganzzahligen Centbetrag und null für fehlende Werte. Rechnung R-042 vom 7. Februar 2027 über 1.234,56 € ist noch offen. Fällig am 21. Februar 2027.",
            answer: t("Only valid JSON, in any key order.", "Nur gültiges JSON, Schlüsselreihenfolge beliebig.") +
                #" {"id":"R-042","datum":"2027-02-07","cent":123456,"bezahltAm":null}"#
        ),
        Example(
            name: t("Schedule", "Zeitplan"),
            prompt: "Plane ab 09:00 Uhr ohne Überschneidungen oder geteilte Aufgaben. Die Präsentation dauert 30 Minuten und muss um 11:00 Uhr enden. Vorher brauchst du 25 Minuten Prüfung, davor 30 Minuten Entwurf und davor 20 Minuten Vorbereitung. Von 09:50 bis 10:05 Uhr ist Pause. Gib jede Aufgabe und die Pause chronologisch mit Start und Ende an.",
            answer: t("All five slots in order. Preparation 09:00–09:20, draft 09:20–09:50, break 09:50–10:05, review 10:05–10:30, presentation 10:30–11:00.",
                      "Alle fünf Blöcke in Reihenfolge. Vorbereitung 09:00–09:20, Entwurf 09:20–09:50, Pause 09:50–10:05, Prüfung 10:05–10:30, Präsentation 10:30–11:00.")
        )
    ]

    var body: some View {
        let example = Self.examples[selected]
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 16) {
                    Picker(t("Task", "Aufgabe"), selection: $selected) {
                        ForEach(Self.examples.indices, id: \.self) { i in
                            Text("\(i + 1). \(Self.examples[i].name)").tag(i)
                        }
                    }
                    .pickerStyle(.menu).font(.headline)
                    .onChange(of: selected) {
                        showAnswer = false
                        unavailable = false
                        copied = false
                    }
                    Text(example.prompt).frame(maxWidth: .infinity, alignment: .leading)
                        .padding(16).cardSurface(18)
                    Button {
                        UIPasteboard.general.setItems([["public.utf8-plain-text": example.prompt]],
                            options: [.localOnly: true, .expirationDate: Date(timeIntervalSinceNow: 120)])
                        copied = true
                    } label: {
                        Label(copied ? t("Copied for 2 minutes", "Für 2 Minuten kopiert") : t("Copy for ChatGPT", "Für ChatGPT kopieren"),
                              systemImage: copied ? "checkmark" : "doc.on.doc")
                    }
                    .buttonStyle(.quietWide)
                    .task(id: copied) {
                        guard copied else { return }
                        do { try await Task.sleep(for: .seconds(2)) } catch { return }
                        copied = false
                    }
                    Button(t("New Lukas draft", "Neuer Entwurf in Lukas")) {
                        if loadPrompt(example.prompt) { dismiss() } else { unavailable=true }
                    }.buttonStyle(.actionWide)
                    if unavailable {
                        Text(t("Choose a fresh iPhone plan chat with no draft or files first.","Wähle zuerst einen leeren iPhone-Chat mit ChatGPT-Abo ohne Entwurf oder Dateien.")).foregroundStyle(.warn)
                    }
                    Text(t("Only fills an empty draft in a fresh chat. Sending is manual.", "Füllt nur einen leeren Entwurf in einem neuen Chat. Du sendest selbst."))
                        .font(.footnote).foregroundStyle(.muted)
                    DisclosureGroup(t("Check the answer", "Antwort prüfen"), isExpanded: $showAnswer) {
                        Text(example.answer).frame(maxWidth: .infinity, alignment: .leading).padding(.top, 6)
                    }
                    Divider()
                    method
                }.padding(18)
            }
            .background(Color.paper).foregroundStyle(.ink).tint(.glowText)
            .navigationTitle(t("Compare plan usage", "Abo-Verbrauch vergleichen"))
            .navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .confirmationAction) { Button(t("Done", "Fertig")) { dismiss() } } }
        }
        .presentationDetents([.large]).presentationBackground(Color.paper)
    }

    private var method: some View {
        VStack(alignment: .leading, spacing: 10) {
            Text(t("How to compare", "So vergleichst du")).font(.headline).foregroundStyle(.ink)
            Text(t("Use a fresh chat for each German prompt in both apps. Match the workspace, model and reasoning level. Alternate which app goes first. Mark any mismatch as inconclusive.",
                   "Nutze für jede Aufgabe in beiden Apps einen frischen Chat mit gleichem Workspace, Modell und gleicher Denktiefe. Wechsle ab, welche App beginnt. Bei Abweichungen ist der Vergleich unsicher."))
            Label(t("Compare Instant separately. Plain text replies there can leave the shared allowance untouched.",
                    "Werte Instant separat aus. Reine Textantworten belasten dort das gemeinsame Kontingent nicht."),
                  systemImage: "exclamationmark.triangle").foregroundStyle(.warn)
            Text(t("Pause other usage. Avoid credits and resets. Record the overall weekly percentage remaining before and after each run once it updates. The app limit is a separate cap.",
                   "Pausiere andere Nutzung. Vermeide Credits und Zeiträume mit Reset. Notiere vor und nach jedem Lauf den aktualisierten Rest des gesamten Wochenkontingents in Prozent. Das App-Limit ist eine eigene Obergrenze."))
            Link(t("Open ChatGPT usage", "ChatGPT-Verbrauch öffnen"), destination: URL(string: "https://chatgpt.com/settings/usage")!)
            Text(t("Count a task as solved only if all criteria pass. For each app, divide total percentage points used, including failures, by tasks solved. Zero solves or rounded readings cannot prove savings.",
                   "Eine Aufgabe zählt nur, wenn alle Kriterien erfüllt sind. Teile je App die insgesamt verbrauchten Prozentpunkte inklusive Fehlversuchen durch die Zahl gelöster Aufgaben. Ohne Treffer oder bei ungenauer Anzeige lässt sich keine Ersparnis belegen."))
        }.font(.subheadline).foregroundStyle(.muted)
    }
}
#endif
