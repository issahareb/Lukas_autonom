// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import AuthenticationServices
import LukasKit
import StoreKit
import SwiftUI
import UniformTypeIdentifiers

/// The account at the hosted Lukas: who, which plan, and everything one can take along or delete.
struct AccountSections: View {
    @Environment(AppState.self) private var app
    @Environment(\.authorizationController) private var apple
    @State private var manages = false
    @State private var export: ExportFile?
    @State private var problem: String?
    @State private var asksToDelete = false
    @State private var asksToClear = false
    @State private var isBusy = false

    var body: some View {
        if app.account?.isLoose == true {
            Section {
                VStack(alignment: .leading, spacing: 12) {
                    Text(t("Keep your Lukas", "Behalte deinen Lukas")).font(.headline)
                    Text(t("This cloud account is currently accessible only from this iPhone. Add a sign-in, and you find him again on every device.", "Bisher erreichst du dieses Cloud-Konto nur von diesem iPhone. Füge eine Anmeldung hinzu, dann findest du ihn auf jedem Gerät wieder.")).font(.subheadline).foregroundStyle(.muted)
                    SignInChoices()
                }
                .buttonStyle(.borderless).padding(.vertical, 6)
            }
        }
        Section(t("Account", "Konto")) {
            if let account = app.account {
                VStack(alignment: .leading, spacing: 3) {
                    if !account.name.isEmpty { Text(account.name).font(.headline) }
                    if !account.email.isEmpty { Text(account.email).font(account.name.isEmpty ? .headline : .subheadline).foregroundStyle(account.name.isEmpty ? Color.ink : .muted).lineLimit(1).truncationMode(.middle) }
                    if account.name.isEmpty && account.email.isEmpty { Text(account.guest != nil ? t("Guest", "Als Gast hier") : account.isLoose ? t("Here by invitation", "Auf Einladung hier") : account.signIn.first == "x" ? t("Signed in with X", "Mit X angemeldet") : t("Signed in with Apple", "Mit Apple angemeldet")).font(.headline) }
                }
                LabeledContent(t("Plan", "Plan")) {
                    VStack(alignment: .trailing, spacing: 1) {
                        Text(account.title).fontWeight(.semibold).foregroundStyle(.ink)
                        if let until = account.until {
                            let day = until.formatted(.dateTime.day().month(.wide).year().locale(AppLanguage.locale))
                            Text(account.renews != true ? t("ends on \(day)", "endet am \(day)") : t("renews on \(day)", "verlängert sich am \(day)")).font(.footnote)
                        }
                    }
                }
                Button(account.isFree ? t("See Pro and Max", "Pro und Max ansehen") : t("See all plans", "Alle Pläne ansehen")) { app.showsPlans = true }.accessibilityIdentifier("plans")
                if account.renews != nil { Button(t("Manage subscription", "Abo verwalten")) { manages = true }.manageSubscriptionsSheet(isPresented: $manages) }
                if account.met == false, account.aiAllowed != false { Button(t("Get to know each other", "Lernt euch kennen")) { app.isMeeting = true }.accessibilityIdentifier("meet") }
                if account.owner == true { NavigationLink(t("Invite friends", "Freunde einladen")) { InvitesView() }.accessibilityIdentifier("invite-friends") }
                if account.owner == true, account.news == true { NavigationLink(t("E-mails to everybody", "E-Mails an alle")) { NewsMailsView() }.accessibilityIdentifier("news-mails") }
                storage(account.storage)
            } else { ProgressView() }
        }

        Section(t("Your data", "Deine Daten")) {
            MemoryImportLink()
            if let problem { ProblemNote(text: problem).listRowInsets(EdgeInsets()) }
            // A sheet on a whole section would belong to each of its rows.
            if let granted = app.account?.aiAllowed {
                if granted {
                    Button(t("Withdraw AI permission", "KI-Freigabe widerrufen"), role: .destructive) {
                        work { try await app.cloud?.withdrawAI(); await app.readAccount() }
                    }.accessibilityIdentifier("withdraw-ai")
                } else {
                    NavigationLink(t("Review AI permission", "KI-Freigabe prüfen")) {
                        ScrollView {
                            Recipients(host: app.address?.host ?? "", providers: app.providers, isHosted: true)
                            if let problem { ProblemNote(text: problem) }
                            if app.account?.aiAllowed == true { Text(t("Permission saved", "Freigabe gespeichert")) }
                            else { Button(t("Agree", "Zustimmen")) { work { try await app.agreeToNewProviders() } }.disabled(isBusy || app.providers.isEmpty).buttonStyle(.actionWide) }
                        }.padding()
                    }.accessibilityIdentifier("review-ai")
                }
                Text(t("Without permission, AI replies and scheduled runs pause. Your data stays available. A JSON export lists files without their contents or computer disk.",
                       "Ohne Freigabe pausieren KI-Antworten und geplante Ausführungen. Deine Daten bleiben verfügbar. Der JSON-Export listet Dateien ohne Inhalt und enthält kein Computerlaufwerk.")).font(.footnote)
            }
            Button(t("Export account data", "Kontodaten exportieren")) { load() }
                .fileExporter(isPresented: Binding(get: { export != nil }, set: { if !$0 { export = nil } }), document: export, contentType: .json, defaultFilename: "lukas-export") { _ in export = nil }
            if let computer = app.account?.computer {
                Button(t("Empty Lukas’ computer", "Lukas’ Computer leeren"), role: .destructive) { asksToClear = true }.accessibilityIdentifier("clear-computer")
                    .confirmationDialog(t("Empty his computer?", "Seinen Computer leeren?"), isPresented: $asksToClear, titleVisibility: .visible) {
                        Button(t("Delete everything on it", "Alles darauf löschen"), role: .destructive) { work { try await app.clearComputer() } }
                    } message: {
                        Text(t("He has been working on it since \(day(computer.since)). Files he gave you in a chat stay.", "Seit dem \(day(computer.since)) arbeitet er darauf. Dateien, die er dir im Chat gegeben hat, bleiben."))
                    }
            }
            Button(t("Delete account", "Konto löschen"), role: .destructive) { asksToDelete = true }.accessibilityIdentifier("delete-account")
                .confirmationDialog(t("Delete your account?", "Konto löschen?"), isPresented: $asksToDelete, titleVisibility: .visible) {
                    Button(t("Delete for good", "Endgültig löschen"), role: .destructive) { delete() }.accessibilityIdentifier("delete-for-good")
                } message: {
                    Text(t("Deletion is permanent. Cloud computer cleanup follows separately. Usage and purchase records remain without the account link.", "Das Löschen ist endgültig. Das Cloud-Laufwerk wird separat gelöscht. Verbrauchs- und Kaufdaten bleiben ohne Kontoverknüpfung erhalten.")
                         + (app.account?.isFree == false ? t(" Your subscription does not end with it. Please cancel it first under “Manage subscription”.", " Dein Abo endet damit nicht. Kündige es bitte vorher unter „Abo verwalten“.") : ""))
                }
        }
        .disabled(isBusy)
    }

    private func storage(_ storage: LukasCloud.Account.Storage) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack {
                Text(t("Files", "Dateien"))
                Spacer()
                Text(t("\(size(storage.used)) of \(size(storage.total))", "\(size(storage.used)) von \(size(storage.total))")).foregroundStyle(.muted).monospacedDigit()
            }
            ProgressView(value: min(1, Double(storage.used) / Double(max(1, storage.total)))).accessibilityHidden(true)
        }
        .padding(.vertical, 4)
    }
    private func day(_ date: Date) -> String { date.formatted(.dateTime.day().month(.wide).locale(AppLanguage.locale)) }
    private func size(_ bytes: Int) -> String { Int64(bytes).formatted(.byteCount(style: .memory).locale(AppLanguage.locale)) }

    private func load() {
        guard let cloud = app.cloud else { return }
        work { export = ExportFile(data: try await cloud.export()) }
    }

    private func delete() {
        work {
            var code: String?
            // Only a fresh answer from Apple lets the server end "Sign in with Apple" there as well.
            if app.account?.signIn.contains("apple") == true {
                do { code = try await AppleID.ask(apple).authorizationCode.map { String(decoding: $0, as: UTF8.self) } }
                catch where SignInChoices.isCancelled(error) { return }
                catch {}
            }
            let wasApple = app.account?.signIn.contains("apple") == true
            let forgotten = try await app.deleteAccount(appleCode: code)
            app.farewell = t("Your account has been deleted.", "Dein Konto wurde gelöscht.")
                + (wasApple && !forgotten ? t(" Apple still lists the sign-in. You remove it in the settings of your iPhone under your name → Sign in with Apple.", " Apple führt die Anmeldung noch. Du entfernst sie in den Einstellungen deines iPhones unter deinem Namen → Mit Apple anmelden.") : "")
        }
    }

    private func work(_ job: @escaping @MainActor () async throws -> Void) {
        isBusy = true
        problem = nil
        Task {
            defer { isBusy = false }
            do { try await job() } catch { problem = SignInChoices.explain(error) }
        }
    }
}

struct ExportFile: FileDocument {
    static let readableContentTypes: [UTType] = [.json]
    let data: Data
    init(data: Data) { self.data = data }
    init(configuration: ReadConfiguration) throws { data = configuration.file.regularFileContents ?? Data() }
    func fileWrapper(configuration: WriteConfiguration) throws -> FileWrapper { FileWrapper(regularFileWithContents: data) }
}
