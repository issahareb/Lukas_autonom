// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import LukasKit
import SwiftUI

struct DiagnosticsView: View {
    let journal: LocalDiagnostics
    @State private var showReport = false

    var body: some View {
        List {
            Section {
                Toggle(t("Record app steps", "App-Abläufe protokollieren"), isOn: Binding(
                    get: { journal.enabled }, set: { journal.enable($0) }
                )).accessibilityIdentifier("local-diagnostics")
            } footer: {
                Text(t("Up to 60 chat, skill, review and subscription events and elapsed seconds stay in memory on this iPhone. No screen recordings, messages, file names or account details. Turning this off, signing out or quitting clears the list.",
                       "Bis zu 60 Chat-, Skill-, Bewertungs- und Aboereignisse und die verstrichenen Sekunden bleiben im Arbeitsspeicher dieses iPhones. Keine Bildschirmaufnahmen, Nachrichten, Dateinamen oder Kontodaten. Ausschalten, Abmelden oder Beenden der App löscht die Liste."))
            }
            if journal.enabled {
                Section(t("Recent steps", "Letzte Schritte")) {
                    if journal.steps.isEmpty {
                        Text(t("Use the chat, then come back here.", "Nutze den Chat und komm dann hierher zurück."))
                            .foregroundStyle(.secondary)
                    }
                    ForEach(Array(journal.steps.enumerated()), id: \.offset) { _, step in
                        LabeledContent(label(step.event), value: "+\(step.seconds) s")
                            .monospacedDigit()
                    }
                }
                if !journal.steps.isEmpty {
                    Section {
                        Button(t("Inspect report", "Bericht prüfen")) { showReport = true }
                        Button(t("Clear steps", "Schritte löschen"), role: .destructive) { journal.erase() }
                    } footer: {
                        Text(t("Nothing is sent automatically. Leaving a conversation does not stop work on the server.",
                               "Es wird nichts automatisch versendet. Beim Verlassen eines Chats kann der Server weiterarbeiten."))
                    }
                }
            }
        }
        .navigationTitle(t("Diagnostics", "Diagnose"))
        .sheet(isPresented: $showReport) {
            NavigationStack {
                ScrollView {
                    Text(journal.report).font(.system(.body, design: .monospaced))
                        .frame(maxWidth: .infinity, alignment: .leading).padding()
                }
                .navigationTitle(t("Report", "Bericht"))
                .toolbar {
                    ToolbarItem(placement: .cancellationAction) {
                        Button(t("Close", "Schließen")) { showReport = false }
                    }
                    ToolbarItem(placement: .primaryAction) {
                        ShareLink(item: journal.report).disabled(journal.steps.isEmpty)
                    }
                }
            }
        }
    }

    private func label(_ event: FlowEvent) -> String {
        switch event {
        case .reviewRequested: t("StoreKit review requested", "Bewertung bei StoreKit angefragt")
        case .workflowOffered: t("Workflow offered", "Skill vorgeschlagen")
        case .workflowSaved: t("Workflow saved", "Skill gespeichert")
        case .templateOpened: t("Template preview opened", "Vorlage angesehen")
        case .templateCopied: t("Template copied", "Vorlage übernommen")
        case .templateStarted: t("Template placed in composer", "Vorlage in das Textfeld eingefügt")
        case .plansLimit: t("Plans opened at limit", "Pläne am Limit geöffnet")
        case .plansAccount: t("Plans opened in account", "Pläne im Konto geöffnet")
        case .plansUsage: t("Plans opened from usage", "Pläne aus Verbrauch geöffnet")
        case .plansTip: t("Plans opened from chat tip", "Pläne über Chathinweis geöffnet")
        case .plansClosed: t("Plan screen closed", "Planansicht geschlossen")
        case .billingMonth: t("Monthly option", "Monatsoption")
        case .billingYear: t("Annual option", "Jahresoption")
        case .purchaseStarted: t("Purchase started", "Kauf gestartet")
        case .purchasePending: t("Purchase pending", "Kauf ausstehend")
        case .purchaseCancelled: t("Purchase cancelled", "Kauf abgebrochen")
        case .purchaseCompleted: t("Purchase verified", "Kauf bestätigt")
        case .purchaseFailed: t("Purchase unresolved", "Kauf ungeklärt")
        case .started: t("Request started", "Anfrage gestartet")
        case .answerSaved: t("Reply saved", "Antwort gespeichert")
        case .stopRequested: t("Stop requested", "Stopp angefordert")
        case .leftWhileBusy: t("Left active chat", "Laufenden Chat verlassen")
        case .reconnecting: t("Checking reply", "Antwort wird geprüft")
        case .unconfirmed: t("Reply unconfirmed", "Antwort unbestätigt")
        case .failed: t("Request failed", "Anfrage fehlgeschlagen")
        case .uploadStarted: t("Upload started", "Upload gestartet")
        case .uploaded: t("Upload finished", "Upload abgeschlossen")
        case .uploadFailed: t("Upload failed", "Upload fehlgeschlagen")
        case .approvalFailed: t("Decision failed", "Freigabeentscheidung fehlgeschlagen")
        }
    }
}
