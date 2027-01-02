// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import LukasKit
import SwiftUI
import UIKit
import UniformTypeIdentifiers

struct WorkbenchView: View {
    @Environment(AppState.self) private var app
    @Environment(\.dismiss) private var dismiss
    let book: Workbench
    var fromTools = false

    var body: some View {
        WorkspaceEditor(book: app.workspaces.book(book), fromTools: fromTools)
            .id(app.workspaces.target)
            .onChange(of: app.workbench !== book || app.isLocked || app.isSignedOut) { _, leave in
                if leave { dismiss() }
            }
    }
}

private struct WorkspaceEditor: View {
    @State private var projects = false
    @State private var choosing = false
    @State private var confirmControl = false
    @Environment(AppState.self) private var app
    @Environment(\.dismiss) private var dismiss
    @Bindable var book: Workbench
    var fromTools = false
    @State private var machineState: String?
    @State private var stateRequest = UUID()
    @State private var section = 0
    @State private var filename = ""
    @State private var naming = false
    @State private var reading = false
    @State private var removing = false
    @State private var importing = false
    @State private var exporting = false
    @State private var problem = ""
    @State private var checking = true
    @State private var verifiedAccount: UUID?
    @State private var attempt = 0
    @State private var console = ""
    @State private var request: Job?
    @State private var running: Task<Void, Never>?
    @State private var phase: LukasCloud.ComputerPhase?
    @State private var started = Date()
    @FocusState private var typing: Bool

    private struct Job: Identifiable {
        let id = UUID()
        let kind: String
        let source: String
        let name: String
        let account: UUID
    }

    private var ready: Bool {
        guard app.computerCloud != nil, !app.isSignedOut, !app.isLocked, let account = app.computerAccount, !checking, verifiedAccount == account.id,
              account.guest == nil, let plan = app.offer?.plans.first(where: { $0.name == account.plan })
        else { return false }
        return plan.computer == true && plan.ide == true
    }

    private var status: String {
        if running != nil {
            switch phase {
            case .preparing: return t("Preparing your computer…", "Dein Rechner wird vorbereitet …")
            case .running: return t("Running your request…", "Dein Auftrag läuft …")
            case nil: return t("Waiting for confirmation…", "Warte auf Bestätigung …")
            }
        }
        if app.computerCloud == nil { return t("Editor on this iPhone", "Editor auf diesem iPhone") }
        if checking { return t("Checking cloud access…", "Cloud-Zugang wird geprüft …") }
        guard let account = app.computerAccount, verifiedAccount == account.id else {
            return t("Couldn’t verify access", "Zugang nicht bestätigt")
        }
        if account.guest != nil { return t("Guest · Local editor", "Gast · Lokaler Editor") }
        if account.isFree { return t("Free · Local editor", "Free · Lokaler Editor") }
        if !ready { return t("Cloud IDE unavailable", "Cloud-IDE nicht verfügbar") }
        switch machineState {
        case "running": return t("Your Linux computer is running", "Dein Linux-Rechner läuft")
        case "sleeping", "stopped": return t("Linux is paused", "Dein Linux-Rechner pausiert")
        case "not_created": return t("Linux starts on first use", "Linux startet bei der ersten Nutzung")
        case nil: return t("Checking computer status…", "Rechnerstatus wird geladen …")
        default: return t("Linux status unknown", "Linux-Status unbekannt")
        }
    }

    private func readStatus() async {
        guard ready, let user = verifiedAccount, let cloud = app.computerCloud else { return }
        let ticket = UUID()
        stateRequest = ticket
        let state = try? await cloud.computerStatus()
        guard !Task.isCancelled, stateRequest == ticket, cloud === app.computerCloud, user == app.computerAccount?.id, user == verifiedAccount else { return }
        machineState = state ?? "unknown"
    }

    var body: some View {
        NavigationStack {
            VStack(alignment: .leading, spacing: 12) {
                Button { typing = false; choosing = true } label: {
                    HStack {
                        Image(systemName: "square.stack.3d.up")
                        Text(verbatim: app.workspaceTitle).multilineTextAlignment(.leading)
                        Spacer()
                        Image(systemName: "chevron.up.chevron.down")
                    }.font(.subheadline.weight(.semibold)).contentShape(.rect)
                }
                .accessibilityLabel(t("Environment", "Arbeitsumgebung") + " · " + app.workspaceTitle)
                .accessibilityIdentifier("workspace-switch")
                .disabled(running != nil || request != nil)
                Label(app.runtimeLabel, systemImage: app.isDemo ? "iphone" : "server.rack")
                    .font(.footnote).fixedSize(horizontal: false, vertical: true)
                    .accessibilityIdentifier("workspace-lukas-server")
                if !app.isHosted, case .linked = app.workspaces.target {
                    if app.address?.isEncrypted != true {
                        Text(t("Computer control requires an HTTPS connection to your Lukas server.",
                               "Für die Steuerung muss dein Lukas-Server über HTTPS verbunden sein.")).font(.footnote)
                    } else if ready || app.workspaces.controlLink != nil {
                        Toggle(t("Let Lukas control this computer", "Lukas darf diesen Rechner steuern"), isOn: Binding(
                            get: { app.workspaces.controlLink != nil },
                            set: { enabled in
                                if enabled { confirmControl = true }
                                else { app.workspaces.setControl(false) }
                            }
                        )).font(.footnote.weight(.medium)).accessibilityIdentifier("workspace-control")
                    }
                }
                HStack {
                    Label(status, systemImage: ready ? "desktopcomputer" : "iphone").font(.footnote)
                        .accessibilityIdentifier("workspace-status")
                    if ready && running == nil {
                        Button { attempt += 1 } label: { Image(systemName: "arrow.clockwise") }
                            .accessibilityLabel(t("Refresh computer status", "Rechnerstatus aktualisieren"))
                    }
                    Spacer()
                    if running != nil {
                        ProgressView()
                        Text(started, style: .timer).monospacedDigit().font(.caption).fixedSize()
                    }
                    files
                }
                if ready {
                    Button { typing = false; projects = true } label: {
                        Label(t("Projects, Terminal & GitHub", "Projekte, Terminal und GitHub"), systemImage: "terminal")
                    }.disabled(running != nil).accessibilityIdentifier("workspace-projects")
                }
                if running != nil && phase == .preparing {
                    Text(t("The first start can take up to four minutes. You can stop it below.",
                           "Der erste Start kann bis zu vier Minuten dauern. Du kannst ihn unten stoppen."))
                        .font(.footnote).foregroundStyle(.secondary)
                }
                Picker(t("View", "Ansicht"), selection: $section) {
                    Text("Editor").tag(0)
                    Text(t("Preview", "Vorschau")).tag(1)
                    Text(t("Console", "Konsole")).tag(2)
                }.pickerStyle(.segmented)
                if !problem.isEmpty { Text(problem).font(.footnote).foregroundStyle(.red) }
                if section == 0 {
                    TextEditor(text: $book.text)
                        .focused($typing).font(.system(.body, design: .monospaced))
                        .autocorrectionDisabled().textInputAutocapitalization(.never)
                        .accessibilityIdentifier("workspace-editor")
                    Text(t("Drafts stay in this session. Export to Files to keep them.",
                           "Entwürfe bleiben in dieser Sitzung. Zum Behalten in Dateien sichern."))
                        .font(.caption).foregroundStyle(.secondary)
                } else if section == 1 {
                    if book.current.html {
                        OfflinePreview(html: book.text).id(book.current.id)
                    } else {
                        ScrollView {
                            Text(verbatim: book.text).textSelection(.enabled).frame(maxWidth: .infinity, alignment: .leading)
                        }
                    }
                } else {
                    ScrollView {
                        Text(verbatim: console.isEmpty ? t("Output of your last run appears here.", "Hier erscheint die Ausgabe des letzten Laufs.") : console)
                            .font(.system(.footnote, design: .monospaced)).textSelection(.enabled)
                            .frame(maxWidth: .infinity, alignment: .leading).padding()
                    }.frame(maxWidth: .infinity, maxHeight: .infinity).background(.quaternary, in: .rect(cornerRadius: 16))
                    consoleHelp.font(.footnote)
                }
                actions
            }
            .padding().navigationTitle(book.current.name).navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button(t("Done", "Fertig")) { dismiss() }.accessibilityIdentifier("close-workspace")
                }
                ToolbarItem(placement: .primaryAction) {
                    Button { exporting = true } label: { Image(systemName: "square.and.arrow.up") }
                        .accessibilityLabel(t("Save to Files", "In Dateien sichern"))
                }
            }
        }
        .sheet(isPresented: $projects) {
            if ready, let cloud = app.computerCloud, let id = verifiedAccount {
                ProjectConsole(cloud: cloud, account: id)
            }
        }
        .sheet(isPresented: $choosing) { WorkspaceChooser(directory: app.workspaces) }
        .alert(t("Allow computer control?", "Rechnersteuerung erlauben?"), isPresented: $confirmControl) {
            Button(t("Allow", "Erlauben")) {
                if ready && !app.isHosted && app.address?.isEncrypted == true && app.workspaces.book(app.workbench) === book {
                    app.workspaces.setControl(true)
                }
            }
            Button(t("Cancel", "Abbrechen"), role: .cancel) {}
        } message: {
            Text(app.runtimeLabel + "\n" + app.workspaceTitle + "\n\n" +
                t("For future chat requests this server can read and modify files and run code using this account's quota. Results can reach the server and its AI providers. Switching workspaces turns control off.",
                  "Bei neuen Chat-Aufträgen darf dieser Server Dateien lesen und ändern und Code mit dem Kontingent dieses Kontos ausführen. Ergebnisse können an den Server und seine KI-Anbieter gehen. Beim Arbeitsplatzwechsel endet die Freigabe."))
        }
        .task(id: attempt) {
            if attempt == 0 && !fromTools { typing = true }
            guard app.computerCloud != nil else { checking = false; return }
            let current = app.computerCloud
            checking = true
            verifiedAccount = nil
            machineState = nil
            do {
                try await app.loadOffer(refresh: true)
                let updated = await app.refreshComputerAccount()
                guard !Task.isCancelled, current === app.computerCloud else { return }
                if updated { verifiedAccount = app.computerAccount?.id }
            } catch { if Task.isCancelled { return } }
            checking = false
            await readStatus()
        }
        .onDisappear { running?.cancel() }
        .alert(t("New file", "Neue Datei"), isPresented: $naming) {
            TextField("main.py", text: $filename).textInputAutocapitalization(.never).autocorrectionDisabled()
            Button(t("Create", "Anlegen")) { add(filename, "") }
            Button(t("Cancel", "Abbrechen"), role: .cancel) {}
        } message: { Text("main.py · app.js · index.html · Notepad.txt") }
        .alert(t("Open Linux file", "Linux-Datei öffnen"), isPresented: $reading) {
            TextField("main.py", text: $filename).textInputAutocapitalization(.never).autocorrectionDisabled()
            Button(t("Open", "Öffnen")) {
                if let user = app.computerAccount {
                    request = Job(kind: "read", source: "", name: filename, account: user.id)
                }
            }
            Button(t("Cancel", "Abbrechen"), role: .cancel) {}
        } message: { Text(t("File name in your Linux work folder", "Dateiname in deinem Linux-Arbeitsordner")) }
        .alert(t("Discard draft?", "Entwurf verwerfen?"), isPresented: $removing) {
            Button(t("Discard", "Verwerfen"), role: .destructive) { book.removeCurrent(); section = 0 }
            Button(t("Cancel", "Abbrechen"), role: .cancel) {}
        }
        .alert(item: $request) { job in
            Alert(title: Text(job.name), message: Text(app.workspaceTitle + "\n" + explanation(job.kind)),
                primaryButton: .default(Text(t("Run", "Ausführen"))) { start(job) },
                secondaryButton: .cancel(Text(t("Cancel", "Abbrechen"))))
        }
        .fileImporter(isPresented: $importing, allowedContentTypes: [.text, .sourceCode, .json], onCompletion: load)
        .fileExporter(isPresented: $exporting, document: DraftFile(text: book.text),
                      contentType: .plainText, defaultFilename: book.current.name) { result in
            if case .failure = result { problem = t("Export failed.", "Export fehlgeschlagen.") }
        }
    }

    private func explanation(_ kind: String) -> String {
        switch kind {
        case "read", "files":
            return t("Reading starts your Linux computer and uses plan credit.", "Zum Lesen startet dein Linux-Rechner und verbraucht Kontingent.")
        case "save":
            return t("Send a new copy to Linux? Uses plan credit. Existing files are kept.", "Neue Kopie an Linux senden? Verbraucht Kontingent. Vorhandene Dateien bleiben erhalten.")
        default:
            return t("Send this file to Linux? Code runs offline for up to 30 seconds, can change files there and uses plan credit.",
                     "Datei an Linux senden? Der Code läuft bis zu 30 Sekunden offline, kann dort Dateien ändern und verbraucht Kontingent.")
        }
    }

    private var files: some View {
        Menu {
            ForEach(book.files) { file in
                Button { book.select(file.id); section = 0; problem = "" } label: {
                    Label(file.name, systemImage: file.id == book.current.id ? "checkmark" : "doc")
                }
            }
            Divider()
            Button(t("New file", "Neue Datei")) { filename = ""; naming = true }
            Button(t("Import", "Importieren")) { importing = true }
            if ready, let user = app.computerAccount, running == nil {
                Button(t("Open Linux file", "Linux-Datei öffnen")) { filename = ""; reading = true }
                Button(t("Save new copy on Linux", "Neue Kopie auf Linux sichern")) {
                    request = Job(kind: "save", source: book.text, name: book.current.name, account: user.id)
                }.disabled(book.text.utf8.count > Workbench.maxBytes)
            }
            Button(t("Discard draft", "Entwurf verwerfen"), role: .destructive) { removing = true }
        } label: { Label(t("Files", "Dateien"), systemImage: "folder") }
    }

    @ViewBuilder private var consoleHelp: some View {
        if app.computerCloud == nil {
            Text(t("This editor runs locally. Use a cloud account with a computer for Python and JavaScript.",
                   "Dieser Editor arbeitet lokal. Für Python und JavaScript brauchst du ein Cloud-Konto mit Rechner."))
        } else if checking {
            ProgressView()
        } else if verifiedAccount == nil || app.computerAccount?.id != verifiedAccount {
            Text(t("Check your connection and try again. Your draft stays open.",
                   "Prüfe deine Verbindung und versuche es erneut. Dein Entwurf bleibt offen."))
        } else if app.computerAccount?.guest != nil {
            Text(t("Guests can edit locally. Sign in with Pro or Max to run code.",
                   "Als Gast kannst du lokal bearbeiten. Zum Ausführen melde dich mit Pro oder Max an."))
        } else if app.computerAccount?.isFree == true {
            Text(t("Free includes local editing. Pro and Max include a Linux computer. Operator access does not change your plan.",
                   "Mit Free kannst du lokal bearbeiten. Pro und Max enthalten einen Linux-Rechner. Betreiberrechte ändern den Tarif nicht."))
        } else if !ready {
            Text(t("Your server hasn’t enabled the computer and IDE for this plan.",
                   "Der Server hat Rechner und IDE für diesen Tarif nicht freigeschaltet."))
        } else if book.current.language == nil {
            Button(t("Create a .py or .js file to run code", "Zum Ausführen eine .py- oder .js-Datei anlegen")) {
                filename = "main.py"
                naming = true
            }
        }
        if app.computerCloud != nil && !ready && !checking {
            Button(t("Check access again", "Zugang erneut prüfen")) { attempt += 1 }
                .accessibilityIdentifier("workspace-refresh")
        }
    }

    @ViewBuilder private var actions: some View {
        HStack {
            if running != nil {
                Button(t("Stop", "Stopp"), role: .destructive) { running?.cancel() }
            } else if ready, let user = app.computerAccount {
                Button(machineState == "not_created" || machineState == "stopped" || machineState == "sleeping"
                       ? t("Start Linux and show files", "Linux starten und Dateien anzeigen")
                       : t("Linux files", "Linux-Dateien")) {
                    request = Job(kind: "files", source: "", name: t("Linux files", "Linux-Dateien"), account: user.id)
                }.accessibilityIdentifier("workspace-linux-files")
                Spacer()
                if let kind = book.current.language {
                    Button(t("Run", "Ausführen")) {
                        guard book.text.utf8.count <= Workbench.maxBytes else { problem = t("Limit 64 KB", "Maximal 64 KB"); return }
                        request = Job(kind: kind, source: book.text, name: book.current.name, account: user.id)
                    }.buttonStyle(.borderedProminent).disabled(book.text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
                }
            }
            if typing { Spacer(); Button { typing = false } label: { Image(systemName: "keyboard.chevron.compact.down") } }
        }
    }

    private func start(_ job: Job) {
        guard ready, app.computerAccount?.id == job.account, app.workspaces.book(app.workbench) === book, let cloud = app.computerCloud, running == nil else { return }
        section = 2
        typing = false
        problem = ""
        console = job.name + "\n"
        started = Date()
        phase = nil
        running = Task {
            let progress = Task {
                while !Task.isCancelled {
                    do { try await Task.sleep(nanoseconds: 3_000_000_000) } catch { return }
                    guard app.computerCloud === cloud, app.computerAccount?.id == job.account else { return }
                    let current = try? await cloud.computerPhase(job.id)
                    guard !Task.isCancelled, app.computerCloud === cloud, app.computerAccount?.id == job.account else { return }
                    phase = current
                }
            }
            defer { progress.cancel(); phase = nil; running = nil }
            do {
                let file = job.kind == "read" || job.kind == "save"
                let result = try await cloud.run(kind: job.kind, source: job.source, requestID: job.id, filename: file ? job.name : nil)
                try Task.checkCancellation()
                guard app.computerCloud === cloud, app.computerAccount?.id == job.account, app.workspaces.book(app.workbench) === book else { return }
                if job.kind == "read", result.code == 0, !result.truncated, !result.timedOut {
                    let local = book.files.contains(where: { $0.name.lowercased() == job.name.lowercased() }) ? "Linux-" + job.name : job.name
                    add(local, result.output)
                } else if job.kind == "read" {
                    console += t("Couldn’t open this file. Check its name, size and text encoding.",
                                 "Datei konnte nicht geöffnet werden. Prüfe Namen, Größe und Textkodierung.")
                } else if file {
                    console += result.code == 0 && !result.timedOut ? t("Saved", "Gesichert") : t("Check the name. Existing files are never overwritten.", "Prüfe den Namen. Vorhandene Dateien bleiben erhalten.")
                } else {
                    console += result.output
                }
                if result.truncated { console += t("\nOutput truncated", "\nAusgabe gekürzt") }
                if result.lost { console += t("\nEarlier files may be missing.", "\nFrühere Dateien können fehlen.") }
                if result.timedOut { console += t("\nTime limit reached", "\nZeitlimit erreicht") }
                else if let code = result.code { console += "\nExit \(code)" }
                else { console += t("\nExit status unknown", "\nEndstatus unbekannt") }
                _ = await app.refreshComputerAccount()
                await readStatus()
            } catch {
                guard app.computerAccount?.id == job.account, app.computerCloud === cloud, app.workspaces.book(app.workbench) === book else { return }
                if let issue = error as? LukasCloud.ComputerProblem {
                    console += describe(issue)
                } else if Task.isCancelled {
                    console += t("Stopped waiting. Check your files before retrying.",
                                 "Warten beendet. Prüfe deine Dateien vor einem neuen Versuch.")
                } else {
                    console += describe(.unknown)
                }
            }
        }
    }

    private func describe(_ issue: LukasCloud.ComputerProblem) -> String {
        switch issue {
        case .filename:
            t("Enter a file name such as main.py without folders.", "Gib einen Dateinamen wie main.py ohne Ordner ein.")
        case .fields, .requestID, .operation:
            t("The request format is invalid. No command ran.", "Die Anfrage hat ein ungültiges Format. Es wurde nichts ausgeführt.")
        case .source:
            t("Check the text or enter a program.", "Prüfe den Text oder gib ein Programm ein.")
        case .size:
            t("The file exceeds 64 KB.", "Die Datei ist größer als 64 KB.")
        case .busy:
            t("Wait for the current task to finish.", "Warte, bis der laufende Auftrag fertig ist.")
        case .duplicate:
            t("Already submitted. Check the result first.", "Schon abgeschickt. Prüfe zuerst das Ergebnis.")
        case .unavailable, .access:
            t("Computer unavailable. Check your plan and emergency stop.", "Rechner nicht verfügbar. Prüfe deinen Tarif und den Notstopp.")
        case .monthly:
            t("Your remaining plan credit is too low for this operation.", "Dein verbleibendes Tarifkontingent reicht für diesen Auftrag nicht aus.")
        case .shared:
            t("The service’s shared budget is currently full. Try again later.",
              "Das gemeinsame Betriebsbudget ist ausgeschöpft. Versuche es später erneut.")
        case .frequency:
            t("Too many requests. Wait a minute.", "Zu viele Anfragen. Warte eine Minute.")
        case .startup:
            t("The computer didn’t start in time. No command ran.", "Der Rechner war nicht rechtzeitig bereit. Es wurde nichts ausgeführt.")
        case .unknown:
            t("Execution unconfirmed. Check your files before retrying.", "Ausführung unbestätigt. Prüfe vor einem neuen Versuch deine Dateien.")
        }
    }

    private func add(_ name: String, _ text: String) {
        guard book.add(name, text: text) else { problem = t("Check name, duplicates and limits (24 files, 64 KB each).", "Namen, Duplikate und Grenzen prüfen (24 Dateien, je 64 KB)."); return }
        problem = ""
        section = 0
    }

    private func load(_ result: Result<URL, Error>) {
        do {
            let url = try result.get()
            guard url.startAccessingSecurityScopedResource() else { throw CocoaError(.fileReadNoPermission) }
            defer { url.stopAccessingSecurityScopedResource() }
            let handle = try FileHandle(forReadingFrom: url)
            defer { try? handle.close() }
            let bytes = try handle.read(upToCount: Workbench.maxBytes + 1) ?? Data()
            guard let text = String(data: bytes, encoding: .utf8) else { throw CocoaError(.fileReadCorruptFile) }
            add(url.lastPathComponent, text)
        } catch { problem = t("Choose a UTF-8 text file up to 64 KB.", "Wähle eine UTF-8-Textdatei bis 64 KB.") }
    }
}

private struct DraftFile: FileDocument {
    static var readableContentTypes: [UTType] { [.plainText] }
    let text: String
    init(text: String) { self.text = text }
    init(configuration: ReadConfiguration) throws {
        guard let data = configuration.file.regularFileContents, let value = String(data: data, encoding: .utf8) else { throw CocoaError(.fileReadCorruptFile) }
        text = value
    }
    func fileWrapper(configuration: WriteConfiguration) throws -> FileWrapper { FileWrapper(regularFileWithContents: Data(text.utf8)) }
}

private struct WorkspaceChooser: View {
    @Environment(AppState.self) private var app
    @Environment(\.dismiss) private var dismiss
    let directory: ComputerWorkspaces
    @State private var login = false
    @State private var adding = false
    @State private var name = ""
    @State private var remove: Keychain.ComputerSession?
    @State private var failed = false

    private var allowsLogin: Bool {
        guard !app.isDemo, !app.isLocked, !app.isSignedOut, app.workspaces === directory,
              AppState.hosted != nil else { return false }
        return !app.isHosted || app.account?.isLoose == false
    }

    private func choose(_ title: String, _ target: ComputerWorkspaces.Target) -> some View {
        Button {
            guard directory === app.workspaces, !app.isLocked, !app.isSignedOut else { return }
            if directory.target != target { directory.select(target) }
            dismiss()
        } label: {
            HStack {
                Text(verbatim: title).foregroundStyle(.primary)
                Spacer()
                if directory.target == target { Image(systemName: "checkmark").foregroundStyle(.glowText) }
            }
        }
        .accessibilityAddTraits(directory.target == target ? .isSelected : [])
    }

    var body: some View {
        NavigationStack {
            List {
                Section {
                    choose(app.primaryWorkspaceTitle, .primary).accessibilityIdentifier("workspace-primary")
                    ForEach(directory.local, id: \.id) { item in
                        choose("iPhone · " + item.name, .local(item.id))
                    }
                    if allowsLogin {
                        ForEach(directory.linked) { session in
                            choose("Cloud · " + session.label, .linked(session.id))
                                .swipeActions(allowsFullSwipe: false) {
                                    Button(t("Disconnect", "Trennen"), role: .destructive) { remove = session }
                                }
                        }
                    }
                } header: {
                    Text(verbatim: app.runtimeLabel)
                } footer: {
                    Text(t("Switching keeps this chat on its server. The editor uses the selected account's computer and allowance. Unsaved drafts stay in this app session.",
                           "Der Chat bleibt auf seinem Server. Für den Editor gelten Rechner und Kontingent des gewählten Kontos. Ungesicherte Entwürfe bleiben während dieser App-Sitzung erhalten."))
                }
                Section {
                    Button { name = ""; adding = true } label: {
                        Label(t("New local workspace", "Neuer lokaler Arbeitsbereich"), systemImage: "folder.badge.plus")
                    }
                    .accessibilityIdentifier("workspace-add-local")
                    if allowsLogin {
                        Button { login = true } label: {
                            Label(t("Link cloud account", "Cloud-Konto verbinden"), systemImage: "icloud.and.arrow.down")
                        }.accessibilityIdentifier("workspace-add-cloud")
                    }
                } footer: {
                    Text(t("Local workspaces keep separate files on this iPhone. Use Save to Files to keep a copy.",
                           "Lokale Arbeitsbereiche trennen die Entwürfe auf diesem iPhone. Über „In Dateien sichern“ behältst du eine Kopie."))
                }
                if failed { Text(t("Could not disconnect.", "Trennen fehlgeschlagen.")) }
            }
            .navigationTitle(t("Environments", "Arbeitsumgebungen"))
            .navigationBarTitleDisplayMode(.inline)
            .toolbar { Button(t("Done", "Fertig")) { dismiss() } }
        }
        .onAppear { if allowsLogin { directory.reload() } }
        .alert(t("New workspace", "Neuer Arbeitsbereich"), isPresented: $adding) {
            TextField(t("Name", "Name"), text: $name)
            Button(t("Add", "Hinzufügen")) {
                guard directory === app.workspaces, !app.isLocked, !app.isSignedOut else { return }
                directory.addLocal(clean)
                dismiss()
            }.disabled(clean.isEmpty || directory.local.contains { $0.name.localizedCaseInsensitiveCompare(clean) == .orderedSame })
            Button(t("Cancel", "Abbrechen"), role: .cancel) {}
        }
        .alert(item: $remove) { item in
            Alert(title: Text(item.label), message: Text(t("Disconnect this computer from the app? Files on Linux are kept.",
                "Rechner von der App trennen? Dateien auf Linux bleiben erhalten.")),
                primaryButton: .destructive(Text(t("Disconnect", "Trennen"))) {
                    if allowsLogin { failed = !directory.unlink(item) }
                }, secondaryButton: .cancel())
        }
        .sheet(isPresented: $login) {
            NavigationStack {
                ScrollView {
                    SignInChoices(computerLogin: { candidate in
                        guard allowsLogin, let account = candidate.account else { return false }
                        if account.id == app.account?.id {
                            directory.select(.primary)
                            if candidate.code != Keychain.read() { app.refuse(candidate) }
                        } else if !directory.connect(candidate) { return false }
                        login = false
                        dismiss()
                        return true
                    }).padding()
                }
                .navigationTitle(t("Link cloud account", "Cloud-Konto verbinden"))
                .navigationBarTitleDisplayMode(.inline)
                .toolbar { Button(t("Cancel", "Abbrechen")) { login = false } }
            }
        }
    }

    private var clean: String { name.trimmingCharacters(in: .whitespacesAndNewlines) }
}


private struct ProjectConsole: View {
    typealias Board = LukasCloud.ProjectBoard
    let cloud: LukasCloud
    let account: UUID
    @Environment(AppState.self) private var app
    @Environment(\.dismiss) private var dismiss
    @State private var board: Board?
    @State private var projectName = ""
    @State private var repo = ""
    @State private var base = "main"
    @State private var branch = "lukas/"
    @State private var token = ""
    @State private var command = ""
    @State private var manager = "npm"
    @State private var packages = ""
    @State private var url = ""
    @State private var filename = ""
    @State private var revision = ""
    @State private var document = ""
    @State private var snapshot = ""
    @State private var stdin = ""
    @State private var focused: UUID?
    @State private var output = ""
    @State private var message = ""
    @State private var objective = ""
    @State private var replies: [UUID: String] = [:]
    @State private var hosts = ""
    @State private var startup = ""
    @State private var omitted = Set<String>()
    @State private var reviewBranch = ""
    @State private var loaded: UUID?
    @State private var downloadPath = ""
    @State private var allowAutonomy = false
    @State private var pending: Submission?
    @State private var submitting: UUID?
    @State private var latest = UUID()

    private struct Submission: Identifiable {
        let id = UUID()
        let kind, project, name, source, sha: String
        let selection: UUID?
    }

    private var active: Board.Project? { board?.projects.first { $0.selection != nil } }
    private var run: Board.Run? { board?.runs.first { $0.id == focused } }
    private var valid: Bool {
        !app.isLocked && !app.isSignedOut && cloud === app.computerCloud && account == app.computerAccount?.id
    }
    private var busy: Bool { submitting != nil || board?.runs.contains(where: { $0.running }) == true }
    private func request(_ kind: String, name: String = "", source: String = "", sha: String = "") {
        let project = ["checkout", "create", "unarchive"].contains(kind) ? projectName : (active?.name ?? "")
        guard valid, !busy, !project.isEmpty else { return }
        pending = Submission(kind: kind, project: project, name: name, source: source, sha: sha, selection: active?.selection)
    }

    private func send(_ job: Submission) {
        guard valid, !busy, active?.selection == job.selection else { return }
        submitting = job.id
        focused = job.id
        message = ""
        output = ""
        let key = ["checkout", "publish"].contains(job.kind) ? token : ""
        if job.kind == "review" { reviewBranch = job.name; omitted.removeAll() }
        if !key.isEmpty { token = "" }
        Task {
            do {
                try await cloud.projectCommand(job.kind, id: job.id, project: job.project, name: job.name,
                                               source: job.source, sha: job.sha, githubToken: key)
            } catch {
                if valid { message = t("Check activity before retrying.", "Bitte prüfe den Verlauf vor einem neuen Versuch.") }
            }
            submitting = nil
            await refresh()
        }
    }

    private func control(_ action: String, _ id: UUID? = nil, value: String = "") {
        guard valid else { return }
        Task {
            do { try await cloud.projectControl(action, id: id, value: value) }
            catch { message = t("Operation unavailable.", "Aktion nicht verfügbar.") }
            await refresh()
        }
    }

    private func refresh() async {
        guard valid else { return }
        let ticket = UUID()
        latest = ticket
        do {
            let state = try await cloud.projects(link: app.workspaces.controlLink)
            guard latest == ticket, valid, !Task.isCancelled else { return }
            let next = state.projects.first(where: { $0.selection != nil })
            if active?.name != next?.name {
                output = ""
                revision = ""
                document = ""
                filename = ""
                command = ""
                reviewBranch = ""
                objective = ""
                replies = [:]
                let prefs = state.settings?.first { $0.project == next?.name }
                startup = prefs?.setup ?? ""
                hosts = prefs?.hosts.joined(separator: ", ") ?? ""
                token = ""
                focused = nil
            }
            board = state
            if focused == nil { focused = state.runs.first?.id }
            if let id = focused, let item = run, item.running || loaded != id {
                let text = try await cloud.projectOutput(id)
                guard latest == ticket, valid, !Task.isCancelled, focused == id else { return }
                output = text
                loaded = item.running ? nil : id
                if item.id == focused, item.phase == "done", item.kind == "edit" { revision = "" }
            }
        } catch {
            if valid && !Task.isCancelled { message = t("Couldn’t load project status.", "Projektstatus konnte nicht geladen werden.") }
        }
    }

    var body: some View {
        NavigationStack {
            List {
                Section {
                    Label(app.runtimeLabel, systemImage: "server.rack")
                    Label(app.workspaceTitle, systemImage: "desktopcomputer")
                    if let origin = active?.origin {
                        Text(verbatim: origin.repo + " · " + origin.base + " · " + String(origin.commit.prefix(8)))
                            .font(.caption.monospaced())
                    }
                    Picker(t("Project", "Projekt"), selection: Binding(
                        get: { active?.name ?? "" }, set: { control("select", value: $0) })) {
                        Text(t("No project", "Kein Projekt")).tag("")
                        ForEach(board?.projects ?? []) { Text(verbatim: $0.name).tag($0.name) }
                    }.disabled(busy)
                    if !app.isHosted, let link = app.workspaces.controlLink, let project = active, let selected = project.selection {
                        Toggle(t("Autonomous offline work", "Autonom offline arbeiten"), isOn: Binding(
                            get: { project.autonomous },
                            set: { on in
                                if on { allowAutonomy = true }
                                else { control("autonomy", selected, value: "off") }
                            }
                        ))
                        .alert(t("Allow offline work?", "Offline-Arbeit erlauben?"), isPresented: $allowAutonomy) {
                            Button(t("Allow", "Erlauben")) { control("autonomy", selected, value: link.uuidString.lowercased()) }
                            Button(t("Cancel", "Abbrechen"), role: .cancel) {}
                        } message: {
                            Text(t("For this selection and session your server may run offline commands on the entire account disk across multiple steps, even with the app closed. Output can reach the model. Online actions still require approval.",
                                   "Für diese Auswahl und Sitzung darf dein Server mehrere Offline-Befehle auf der gesamten Kontofestplatte ausführen, auch bei geschlossener App. Ergebnisse können an das Modell gehen. Online-Aktionen benötigen weiter eine Freigabe."))
                        }
                    }
                } footer: {
                    Text(t("Selection applies to this account. Projects share the same disk. Switching ends active chat grants.",
                           "Die Auswahl gilt für dieses Konto. Projekte teilen sich die Festplatte. Ein Wechsel beendet laufende Chatfreigaben."))
                }
                if !message.isEmpty { Text(message).foregroundStyle(.secondary) }
                assignments
                if active != nil {
                    terminal
                    files
                    setup
                    backups
                }
                github
                activity
            }
            .autocorrectionDisabled().textInputAutocapitalization(.never)
            .navigationTitle(t("Projects", "Projekte")).navigationBarTitleDisplayMode(.inline)
            .toolbar { Button(t("Done", "Fertig")) { dismiss() } }
        }
        .task {
            while !Task.isCancelled && valid {
                await refresh()
                try? await Task.sleep(for: .seconds(busy ? 1 : 5))
            }
        }
        .onChange(of: valid) { _, ok in if !ok { token = ""; dismiss() } }
        .alert(item: $pending) { job in
            let detail = job.kind == "publish"
                ? t("Create a new branch and draft PR with the reviewed files? Repository automations may run.",
                    "Neuen Branch und Entwurfs-PR mit den angezeigten Dateien erstellen? Repository-Automationen können starten.")
                : t("Uses this account’s allowance and can change files. Work continues when the app closes.",
                    "Verbraucht Kontingent und kann Dateien ändern. Der Auftrag läuft bei geschlossener App weiter.")
            return Alert(title: Text(job.kind + " · " + job.project),
                         message: Text([job.name, ["install", "download", "checkout"].contains(job.kind) ? job.source : "", detail].joined(separator: "\n")),
                         primaryButton: .default(Text(t("Confirm", "Bestätigen"))) { send(job) },
                         secondaryButton: .cancel())
        }
    }

    private var assignments: some View {
        Section(t("Autonomous tasks", "Autonome Aufträge")) {
            if let id = active?.selection {
                TextField(t("Goal and restrictions", "Ziel und Einschränkungen"), text: $objective, axis: .vertical)
                    .lineLimit(2...8)
                Text(t("Runs on your cloud computer while the app is closed and uses your allowance. Offline commands can change any project on this account.",
                       "Läuft bei geschlossener App auf deinem Cloud-Rechner und verbraucht Kontingent. Offline-Befehle können alle Projekte dieses Kontos ändern."))
                    .font(.caption).foregroundStyle(.secondary)
                Button(t("Start in working copy", "In Arbeitskopie starten")) {
                    control("task", id, value: objective)
                    objective = ""
                }.disabled(objective.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
                DisclosureGroup(t("Project environment", "Projektumgebung")) {
                    TextField(t("Allowed download hosts, comma-separated", "Erlaubte Download-Domains, mit Komma trennen"), text: $hosts)
                    Text(t("Empty allows any approved public HTTPS download. Each download requires confirmation.",
                           "Leer erlaubt jeden bestätigten öffentlichen HTTPS-Download. Jeder Download erfordert eine Freigabe.")).font(.caption)
                    TextField(t("Offline setup for new working copies", "Offline-Setup für neue Arbeitskopien"), text: $startup, axis: .vertical)
                        .font(.body.monospaced())
                    Button(t("Save environment", "Umgebung speichern")) { control("settings", id, value: hosts + "\n" + startup) }
                }
            }
            ForEach(board?.tasks ?? []) { work in
                DisclosureGroup {
                    taskDetails(work)
                } label: {
                    VStack(alignment: .leading) {
                        Text(verbatim: work.instruction).lineLimit(2)
                        Text(verbatim: work.project + " · " + work.state).font(.caption)
                    }
                }
            }
        }
    }

    private func answer(_ id: UUID) -> Binding<String> {
        Binding(get: { replies[id] ?? "" }, set: { replies[id] = $0 })
    }

    @ViewBuilder private func taskDetails(_ work: Board.Work) -> some View {
        Text(verbatim: work.checkpoint)
        Text(verbatim: work.result).textSelection(.enabled)
        Text(t("Computer usage", "Rechnerverbrauch") + String(format: " · $%.6f", work.micros / 1_000_000)).font(.caption)
        Text(t("Model usage", "Modellverbrauch") + String(format: " · $%.6f", work.modelMicros / 1_000_000)).font(.caption)
        if let model = work.lastModel { Text(verbatim: model).font(.caption.monospaced()) }
        if work.project == active?.name {
            if work.state == "approval" {
                Text(t("Approval uses this cloud account. A task may edit files and spend your allowance.", "Freigabe für dieses Cloud-Konto. Ein Auftrag kann Dateien ändern und Kontingent verbrauchen.")).font(.caption)
                Button(t("Allow once", "Einmal erlauben")) { control("acceptTask", work.id, value: work.result) }
            }
            if ["queued", "executing"].contains(work.state) {
                TextField(t("Instructions for the next step", "Hinweis für den nächsten Schritt"), text: answer(work.id), axis: .vertical)
                Button(t("Send update", "Hinweis senden")) {
                    control("steerTask", work.id, value: replies[work.id] ?? "")
                    replies[work.id] = ""
                }.disabled((replies[work.id] ?? "").isEmpty)
            }
            if ["blocked", "budget"].contains(work.state) {
                TextField(t("Additional instructions", "Ergänzende Hinweise"), text: answer(work.id), axis: .vertical)
                Button(t("Resume after checking", "Nach Prüfung fortsetzen")) {
                    control("resumeTask", work.id, value: replies[work.id] ?? "")
                    replies[work.id] = ""
                }
            }
        }
        if ["done", "stopped", "blocked"].contains(work.state),
           board?.projects.contains(where: { $0.name == work.lane }) == true {
            Button(t("Open working copy", "Arbeitskopie öffnen")) { control("select", value: work.lane) }.disabled(busy)
        }
        if !["done", "stopped"].contains(work.state) {
            Button(t("Stop task", "Auftrag stoppen"), role: .destructive) { control("haltTask", work.id) }
        }
    }

    private struct Render: Decodable { let png, dom: String }
    private var terminal: some View {
        Section("Terminal") {
            Button(t("Render local HTML", "Lokale HTML-Vorschau")) {
                request("preview", name: filename.isEmpty ? "index.html" : filename)
            }.disabled(busy)
            if run?.kind == "preview", run?.phase == "done",
               let render = try? JSONDecoder().decode(Render.self, from: Data(output.utf8)),
               let bytes = Data(base64Encoded: render.png), let image = UIImage(data: bytes) {
                Image(uiImage: image).resizable().scaledToFit()
                DisclosureGroup("DOM") { Text(verbatim: render.dom).font(.caption.monospaced()) }
            }
            TextField(t("Bash command or setup script", "Bash-Befehl oder Setup-Skript"), text: $command, axis: .vertical)
                .font(.body.monospaced()).lineLimit(1...8)
            Button(t("Run", "Ausführen")) { request("terminal", source: command) }.disabled(busy || command.isEmpty)
            Button(t("Start interactive Bash", "Interaktive Bash starten")) { request("interactive") }.disabled(busy)
            if let item = run, item.running {
                Text(verbatim: item.project + " · " + item.kind + " · " + item.phase)
                if item.kind == "interactive" {
                    TextField(t("Input", "Eingabe"), text: $stdin)
                    Button(t("Send line", "Zeile senden")) { control("input", item.id, value: stdin + "\n"); stdin = "" }
                    Button("Ctrl-C") { control("input", item.id, value: "\u{03}") }
                    Button("Ctrl-D") { control("input", item.id, value: "\u{04}") }
                }
                Button(t("Stop", "Stoppen"), role: .destructive) { control("stop", item.id) }
            }
            if let item = run {
                Text(verbatim: item.kind + " · " + item.project + " · " + item.phase + (item.code.map { " · Exit \($0)" } ?? ""))
                    .font(.caption)
            }
            if !output.isEmpty && !(run?.kind == "preview" && run?.phase == "done") {
                ScrollView([.horizontal, .vertical]) {
                    Text(verbatim: output).font(.caption.monospaced()).textSelection(.enabled)
                }.frame(minHeight: 140, maxHeight: 340)
            }
        }
    }

    private var files: some View {
        Section {
            DisclosureGroup(t("Project files", "Projektdateien")) {
                TextField("src/main.ts", text: $filename).onChange(of: filename) { _, _ in revision = "" }
                Button(t("Read file", "Datei lesen")) { request("open", name: filename) }.disabled(filename.isEmpty)
                Button(t("Load response into editor", "Antwort in Editor laden")) {
                    if let file = try? JSONDecoder().decode([String:String].self, from: Data(output.utf8)), file["name"] == filename,
                       let text = file["text"], let sha = file["sha"] { document = text; revision = sha }
                }.disabled(run?.kind != "open" || run?.project != active?.name || run?.phase != "done")
                TextEditor(text: $document).font(.caption.monospaced()).frame(minHeight: 140)
                Button(t("Save file", "Datei speichern")) { request("edit", name: filename, source: document, sha: revision) }
                    .disabled(filename.isEmpty)
                Button(t("Show changes", "Änderungen anzeigen")) { request("changes") }
            }.disabled(busy)
        }
    }

    private struct Dependencies: Decodable {
        let npm, pip, missing: [String]?
    }

    private var setup: some View {
        Section {
            DisclosureGroup(t("Dependencies and downloads", "Abhängigkeiten und Downloads")) {
                Button(t("Detect dependencies", "Abhängigkeiten erkennen")) { request("setup") }
                if run?.kind == "setup", run?.phase == "done", run?.project == active?.name,
                   let plan = try? JSONDecoder().decode(Dependencies.self, from: Data(output.utf8)) {
                    ForEach(["npm", "pip", "apt"], id: \.self) { source in
                        let names = (source == "npm" ? plan.npm : source == "pip" ? plan.pip : plan.missing) ?? []
                        if !names.isEmpty {
                            Button(t("Review", "Prüfen") + " · " + source + " (\(names.count))") {
                                manager = source
                                packages = names.joined(separator: " ")
                            }
                        }
                    }
                }
                Picker(t("Source", "Quelle"), selection: $manager) {
                    ForEach(["npm", "pip", "apt"], id: \.self) { Text($0) }
                }
                TextField(t("Space-separated packages", "Pakete mit Leerzeichen trennen"), text: $packages)
                Button(t("Install", "Installieren")) { request("install", name: manager, source: packages) }.disabled(packages.isEmpty)
                TextField("https://", text: $url)
                TextField(t("New file path", "Neuer Dateipfad"), text: $downloadPath)
                Button(t("Download", "Herunterladen")) { request("download", name: downloadPath, source: url) }
                    .disabled(downloadPath.isEmpty || url.isEmpty)
            }.disabled(busy)
        }
    }

    private var backups: some View {
        Section {
            DisclosureGroup(t("Snapshots", "Sicherungen")) {
                Button(t("Back up sources to cloud storage", "Quellstand im Cloud-Speicher sichern")) { request("archive") }
                Text(t("Includes local configuration. Excludes Git history and node_modules.", "Enthält lokale Konfiguration. Git-Verlauf und node_modules sind ausgenommen.")).font(.caption)
                Button(t("Save snapshot", "Stand sichern")) { request("snapshot") }
                Button(t("List snapshots", "Sicherungen anzeigen")) { request("snapshots") }
                TextField("Snapshot-ID", text: $snapshot)
                TextField(t("New project name", "Neuer Projektname"), text: $projectName)
                Button(t("Restore as copy", "Als Kopie wiederherstellen")) {
                    request("restore", name: projectName, source: snapshot)
                }.disabled(snapshot.isEmpty || projectName.isEmpty)
            }.disabled(busy)
        }
    }

    private struct Review: Decodable {
        struct Entry: Decodable { let path: String }
        let tree: [Entry]
    }
    @ViewBuilder private func reviewOptions(_ hash: String) -> some View {
        if let model = try? JSONDecoder().decode(Review.self, from: Data(output.dropFirst(65).utf8)) {
            let paths = model.tree.map(\.path)
            let selected = paths.filter { !omitted.contains($0) }
            let json = String(decoding: (try? JSONEncoder().encode(selected)) ?? Data(), as: UTF8.self)
            ForEach(paths, id: \.self) { path in
                Toggle(isOn: Binding(get: { !omitted.contains(path) }, set: { chosen in
                    if chosen { omitted.remove(path) } else { omitted.insert(path) }
                })) { Text(verbatim: path) }
            }
            if selected.count != paths.count {
                Button(t("Review selected files", "Auswahl erneut prüfen")) {
                    request("review", name: branch, source: json)
                }.disabled(selected.isEmpty)
            } else {
                Button(t("Publish draft PR", "Entwurfs-PR veröffentlichen")) {
                    request("publish", name: branch, source: json, sha: hash)
                }.disabled(token.isEmpty && board?.git?.linked != true)
            }
        }
    }

    private var github: some View {
        Section {
            DisclosureGroup(t("New project and GitHub", "Neues Projekt und GitHub")) {
                TextField(t("New project name", "Neuer Projektname"), text: $projectName)
                Button(t("Create empty project", "Leeres Projekt erstellen")) { request("create") }.disabled(projectName.isEmpty)
                ForEach(board?.backups ?? []) { backup in
                    Button(t("Restore copy", "Kopie wiederherstellen") + " · " + backup.name + " · " + String(backup.id.uuidString.prefix(8))) {
                        request("unarchive", source: backup.id.uuidString.lowercased())
                    }.disabled(projectName.isEmpty)
                }
                if let code = board?.git?.code {
                    Text(verbatim: code).textSelection(.enabled)
                    Link(t("Authorize on GitHub", "Auf GitHub bestätigen"), destination: URL(string: "https://github.com/login/device")!)
                    Button(t("Finish linking", "Verbindung abschließen")) { control("finish") }
                }
                if board?.git?.linked == true || board?.git?.code != nil {
                    Button(t("Disconnect GitHub", "GitHub trennen")) { control("disconnect") }
                } else {
                    Button(t("Connect GitHub App", "GitHub App verbinden")) { control("connect") }
                }
                TextField("owner/repo", text: $repo)
                TextField("Base branch", text: $base)
                SecureField(t("GitHub token for this action", "GitHub-Token für diese Aktion"), text: $token)
                Button(t("Import branch", "Branch importieren")) { request("checkout", name: repo, source: base) }
                    .disabled(projectName.isEmpty || repo.isEmpty || base.isEmpty)
                if active?.origin != nil {
                    TextField("lukas/…", text: $branch)
                    Button(t("Review files for GitHub", "Dateien für GitHub prüfen")) { request("review", name: branch) }
                    if let item = run, item.kind == "review", item.phase == "done", item.project == active?.name,
                       reviewBranch == branch, let hash = output.split(separator: "\n").first, hash.count == 64 {
                        reviewOptions(String(hash))
                    }
                }
            }.disabled(busy)
        } footer: {
            Text(t("Use a fine-grained token for one repository. Only the cloud service receives it for this request.",
                   "Verwende einen eingeschränkten Token für ein Repository. Nur der Cloud-Dienst erhält ihn für diesen Auftrag."))
        }
    }

    private var activity: some View {
        Section(t("Recent activity · 30 days", "Letzte Aktivitäten · 30 Tage")) {
            ForEach(board?.runs ?? []) { item in
                Button { focused = item.id; loaded = nil; output = ""; Task { await refresh() } } label: {
                    Text(verbatim: item.project + " · " + item.kind + " · " + item.phase)
                }
                if let proposal = item.proposal, item.phase == "waiting" {
                    Text(verbatim: proposal.detail).font(.caption.monospaced())
                    Button(t("Allow once", "Einmal erlauben")) { control("approve", item.id, value: proposal.detail) }
                }
                if item.running {
                    Button(t("Stop", "Stoppen"), role: .destructive) { control("stop", item.id) }
                }
            }
        }
    }
}
