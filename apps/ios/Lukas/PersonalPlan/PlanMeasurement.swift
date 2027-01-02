// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
#if DEBUG && LUKAS_PLAN_COMPARISON
import SwiftUI
import UIKit

/// The log contains no prompt, answer, account identifier or token value.
/// No conversion between token counts, app limits and plan percentage points.
struct PlanUsage: Encodable {
    let model, effort: String?
    let input, output, cached, thinking, total: Int?
}

struct PlanMeasurement: Identifiable {
    let id = UUID()
    let started: Date
    let model: String
    let context: Int
    let task: Int
    let seconds: Double?
    let usage: PlanUsage?
}

struct PlanMeasurements: View {
    @Environment(\.dismiss) private var dismiss
    let runs: [PlanMeasurement]
    @Binding var notes: [UUID: PlanPair]
    @State private var copied = false

    var body: some View {
        NavigationStack {
            List {
                Section {
                    Text(t("Record the remaining weekly percentage immediately before and after each separate run. Use the same workspace and period. Do not mix in the app-specific limit.",
                           "Notiere vor und nach jedem einzelnen Lauf das verbleibende Wochenkontingent. Verwende denselben Workspace und Zeitraum. Das separate App-Limit hat eine andere Bezugsgröße."))
                    Text(t("An unchanged rounded value proves no saving. Exclude resets, other activity and differing models or reasoning settings from direct comparisons.",
                           "Gleiche gerundete Werte belegen keine Ersparnis. Bei einem Reset, paralleler Nutzung oder abweichendem Modell oder Denkaufwand ist der Vergleich unsicher."))
                    Link(t("Manage usage", "Nutzung verwalten"), destination: URL(string: "https://chatgpt.com/settings/usage")!)
                }.font(.footnote)
                summary
                Button(copied ? t("Measurements copied for two minutes", "Messwerte für zwei Minuten kopiert") :
                        t("Copy measurements without messages", "Messwerte ohne Nachrichten kopieren")) {
                    copyMeasurements()
                }
                .task(id: copied) {
                    guard copied else { return }
                    do { try await Task.sleep(for: .seconds(2)) } catch { return }
                    copied = false
                }
                ForEach(Array(runs.enumerated().reversed()), id: \.element.id) { index, run in
                    Section {
                        HStack {
                            Text("#\(run.task) · " + (run.usage?.model ?? run.model))
                            Spacer()
                            Text(run.started.formatted(date: .omitted, time: .standard))
                        }
                        if let seconds = run.seconds {
                            LabeledContent("L.U.K.A.S.", value: seconds.formatted(.number.precision(.fractionLength(2))) + " s")
                        }
                        if let usage = run.usage {
                            LabeledContent(t("Reasoning", "Denkaufwand"), value: usage.effort ?? "—")
                            count(t("Total tokens", "Token gesamt"), usage.total)
                            count(t("Input", "Eingabe"), usage.input)
                            count(t("Of which cached", "Davon im Cache"), usage.cached)
                            count(t("Output", "Ausgabe"), usage.output)
                            count(t("Of which reasoning", "Davon Denktoken"), usage.thinking)
                        } else {
                            Text(t("Incomplete. Usage may still apply.", "Unvollständig. Es kann trotzdem Verbrauch entstanden sein.")).foregroundStyle(.warn)
                        }
                        PlanPairEditor(pair: Binding(get: { notes[run.id] ?? PlanPair() },
                                                     set: { notes[run.id] = $0 }))
                    } header: {
                        Text(t("Run \(index + 1) · \(run.context) prior turns", "Lauf \(index + 1) · \(run.context) vorherige Fragen"))
                    }
                }
                Section {
                    Text(t("Missing metrics are marked with a dash. Copy your results before disconnecting. All measurements stay in memory during this session.",
                           "Ein Strich bedeutet, dass die Angabe fehlt. Sichere die Ergebnisse vor dem Trennen. Alle Messungen bleiben nur für diese Sitzung im Arbeitsspeicher."))
                }.font(.footnote)
            }
            .navigationTitle(t("Compare usage", "Verbrauch vergleichen"))
            .navigationBarTitleDisplayMode(.inline)
            .toolbar { Button(t("Done", "Fertig")) { dismiss() } }
        }
    }

    private func copyMeasurements() {
        struct Row: Encodable {
            let number: Int
            let task: Int
            let time: Date
            let model: String
            let previousTurns: Int
            let completed: Bool
            let seconds: Double?
            let usage: PlanUsage?
            let comparison: PlanPair?
        }
        let rows = runs.enumerated().map { index, run in
            Row(number: index + 1, task: run.task, time: run.started, model: run.model, previousTurns: run.context,
                completed: run.usage != nil, seconds: run.seconds, usage: run.usage, comparison: notes[run.id])
        }
        let encoder = JSONEncoder()
        encoder.dateEncodingStrategy = .iso8601
        encoder.outputFormatting = [.prettyPrinted, .sortedKeys]
        guard let data = try? encoder.encode(rows) else { return }
        UIPasteboard.general.setItems([["public.utf8-plain-text": String(decoding: data, as: UTF8.self)]],
                                      options: [.localOnly: true, .expirationDate: Date(timeIntervalSinceNow: 120)])
        copied = true
    }

    private var summary: some View {
        let eligible = runs.compactMap { run -> PlanPair? in
            guard run.context == 0, let note = notes[run.id], note.comparable,
                  note.local.difference != nil, note.chatGPT.difference != nil,
                  note.local.passed != nil, note.chatGPT.passed != nil,
                  run.usage != nil || note.local.passed == false else { return nil }
            return note
        }
        return Section {
            Text(t("\(eligible.count) of \(runs.count) comparable pairs", "\(eligible.count) von \(runs.count) vergleichbaren Paaren"))
            if !eligible.isEmpty {
                score("L.U.K.A.S.", eligible.map(\.local))
                score("ChatGPT", eligible.map(\.chatGPT))
            }
            Text(t("Includes failures. Only complete pairs with fresh chats that you mark comparable count. Rounded readings are estimates.",
                   "Fehlversuche zählen mit. Es zählen nur vollständige, als vergleichbar markierte Paare mit leeren Startchats. Gerundete Werte sind Schätzungen."))
                .font(.footnote).foregroundStyle(.muted)
        }
    }

    private func score(_ name: String, _ values: [PlanReading]) -> some View {
        let used = values.compactMap(\.difference).reduce(0, +)
        let solved = values.filter { $0.passed == true }.count
        let ratio = solved > 0 && used > 0
            ? (used / Double(solved)).formatted(.number.precision(.fractionLength(0...3))) : "—"
        return VStack(alignment: .leading) {
            Text(name).font(.headline)
            Text(t("\(solved) solved · \(ratio) percentage points per solved task",
                   "\(solved) gelöst · \(ratio) Prozentpunkte pro gelöster Aufgabe")).font(.subheadline)
        }
    }

    private func count(_ title: String, _ amount: Int?) -> some View {
        LabeledContent(title, value: amount.map { String($0) } ?? "—")
    }
}

struct PlanPair: Encodable {
    var counterpart = "", time = ""
    var comparable = false
    var local = PlanReading(), chatGPT = PlanReading()
}

struct PlanReading: Encodable {
    var before = "", after = ""
    var passed: Bool?
    var difference: Double? {
        guard let a = Double(before.replacingOccurrences(of: ",", with: ".")),
              let b = Double(after.replacingOccurrences(of: ",", with: ".")),
              (0...100).contains(a), (0...100).contains(b), a >= b else { return nil }
        return a - b
    }
}

private struct PlanPairEditor: View {
    @Binding var pair: PlanPair

    var body: some View {
        TextField(t("ChatGPT model and effort", "ChatGPT-Modell und Denkaufwand"), text: $pair.counterpart)
        TextField(t("ChatGPT seconds", "ChatGPT in Sekunden"), text: $pair.time).keyboardType(.decimalPad)
        reading("L.U.K.A.S.", $pair.local)
        reading("ChatGPT", $pair.chatGPT)
        Toggle(t("Same task and comparable conditions", "Gleiche Aufgabe und vergleichbare Bedingungen"), isOn: $pair.comparable)
    }

    private func reading(_ name: String, _ reading: Binding<PlanReading>) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            Text(name).font(.headline)
            HStack {
                TextField(t("Before %", "Vorher %"), text: reading.before)
                TextField(t("After %", "Nachher %"), text: reading.after)
            }.keyboardType(.decimalPad).textFieldStyle(.roundedBorder)
            if let delta = reading.wrappedValue.difference {
                Text(delta.formatted(.number.precision(.fractionLength(0...3))) + t(" percentage points", " Prozentpunkte"))
            } else if !reading.wrappedValue.before.isEmpty && !reading.wrappedValue.after.isEmpty {
                Text(t("Check percentages and reset time.", "Prozentwerte und Reset prüfen.")).foregroundStyle(.warn)
            }
            Picker(t("Task solved", "Aufgabe gelöst"), selection: reading.passed) {
                Text("—").tag(Bool?.none)
                Text(t("Yes", "Ja")).tag(Bool?.some(true))
                Text(t("No", "Nein")).tag(Bool?.some(false))
            }
        }
    }
}
#endif
