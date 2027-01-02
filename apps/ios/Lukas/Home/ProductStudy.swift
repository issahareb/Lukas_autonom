// SPDX-FileCopyrightText: 2027 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import LukasKit
import SwiftUI

enum ProductTest: String {
    case setup = "onboarding-v1", progress = "progress-v1", followup = "followup-v1"
    @MainActor var name: String {
        switch self {
        case .setup: t("First task", "Erste Aufgabe")
        case .progress: t("Live progress", "Live-Fortschritt")
        case .followup: t("Next task", "Folgeaufgaben")
        }
    }
}

extension AppState {
    func productArm(_ test: ProductTest) -> String? {
        guard !isSignedOut, !isLocked, cloud != nil, account?.invited != true,
              account?.temporaryPlan != true, let study = account?.productStudy,
              study.name == test.rawValue, study.ticket != nil, let expiry = study.expiry, expiry > Date()
        else { return nil }
        return study.arm
    }

    func productSignal(_ test: ProductTest, _ event: String) {
        guard productArm(test) != nil, let cloud, let study = account?.productStudy,
              let ticket = study.ticket else { return }
        let key = ticket.uuidString + "/" + event
        guard productSignals.insert(key).inserted else { return }
        Task { [weak self] in
            guard let self, self.cloud === cloud, self.account?.productStudy?.ticket == ticket else { return }
            do { try await cloud.studySignal(study,event:event) }
            catch { self.productSignals.remove(key) }
        }
    }
}

struct StudyChoice: View {
    @Environment(AppState.self) private var app
    let cloud: LukasCloud
    let setup: Bool
    @State private var busy = false
    @State private var failed = false
    @State private var revoked = false
    @State private var expanded = false
    var body: some View {
        VStack(alignment:.leading,spacing:10) {
            if app.account?.invited != true, app.account?.temporaryPlan != true,
               let study = app.account?.productStudy, let test = ProductTest(rawValue:study.name) {
                if study.eligible && test == .setup && !setup {
                    Text(t("Participation is available at the start of setup.","Die Teilnahme ist zu Beginn der Einrichtung möglich."))
                } else if study.eligible {
                    DisclosureGroup(t("Optional product comparison", "Freiwilliger App-Vergleich"),isExpanded:$expanded) {
                        VStack(alignment:.leading,spacing:10) {
                            Text(test.name).font(.headline)
                            Text(t("For up to 30 days your account gets one of two versions. We compare actions, use, ratings, returns and costs by group. The assignment, build number, test account status, links to requests with suggestions and first occurrence of selected actions are kept for up to 90 days. A single coarse group result may be kept permanently if enough people take part. No chat text or replay. You can withdraw in Settings without affecting your plan.",
                                   "Dein Konto erhält für bis zu 30 Tage eine von zwei Varianten. Wir vergleichen Aktionen, Nutzung, Bewertungen, Rückkehr und Kosten je Gruppe. Zuteilung, Build, Testkontostatus, Verweise auf Anfragen mit Vorschlag und das erste Auftreten ausgewählter Aktionen bleiben bis zu 90 Tage gespeichert. Bei ausreichend großen Gruppen kann ein grob gerundetes Gesamtergebnis dauerhaft erhalten bleiben. Ohne Chattexte oder Replay. Widerruf in den Einstellungen ohne Auswirkung auf deinen Tarif."))
                                .font(.footnote).foregroundStyle(.secondary)
                            Button(t("Agree and join", "Zustimmen und teilnehmen")) { change(test) }
                                .buttonStyle(.bordered).disabled(busy)
                        }.padding(.top,8)
                    }
                } else if let expiry = study.expiry {
                    LabeledContent(test.name,value:expiry.formatted(date:.abbreviated,time:.omitted))
                }
            }
            if !setup || app.account?.productStudy?.ticket != nil {
                Button(t("Withdraw and erase product tests","App-Vergleiche widerrufen und löschen"),role:.destructive) {
                    confirm = true
                }.disabled(busy).buttonStyle(.borderless)
            }
            if busy { ProgressView() }
            if failed { Text(t("Change not confirmed. Please refresh.", "Änderung nicht bestätigt. Bitte aktualisieren.")).font(.footnote) }
            if revoked { Text(t("Product comparisons erased.","App-Vergleiche gelöscht.")).font(.footnote) }
        }
        .confirmationDialog(t("Delete participation and all product test events?","Teilnahme und alle App-Vergleichsereignisse löschen?"),isPresented:$confirm) {
            Button(t("Withdraw","Widerrufen"),role:.destructive) { change(nil) }
        }
    }
    @State private var confirm = false
    private func change(_ test: ProductTest?) {
        guard !busy, app.cloud === cloud, !app.isLocked else { return }
        busy = true
        failed = false
        revoked = false
        Task {
            defer { busy = false }
            do {
                if let test {
                    let build = Int(Bundle.main.object(forInfoDictionaryKey:"CFBundleVersion") as? String ?? "") ?? 0
                    try await cloud.joinStudy(test.rawValue,build:build)
                } else {
                    try await cloud.leaveStudies()
                    if app.cloud === cloud { app.clearProductStudy(); revoked = true }
                }
                guard app.cloud === cloud else { return }
                if !(await app.refreshAccount()) { failed = true }
                expanded = false
            } catch { failed = true }
        }
    }
}

struct StudySettings: View {
    let cloud: LukasCloud
    var body: some View {
        Form {
            Section { StudyChoice(cloud:cloud,setup:false) } footer: {
                Text(t("Separate from pricing research, session sharing and service metrics. Withdrawal deletes the product test assignment and events across your devices.",
                       "Getrennt von Tarifvergleichen, Sitzungsfreigabe und Betriebskennzahlen. Der Widerruf löscht die Zuteilung und Ereignisse deiner App-Vergleiche geräteübergreifend."))
            }
        }.navigationTitle(t("Product comparisons","App-Vergleiche"))
    }
}
