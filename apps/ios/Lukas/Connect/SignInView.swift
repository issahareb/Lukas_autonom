// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import AuthenticationServices
import LukasKit
import SwiftUI

/// Apple, Google, X or e-mail: one tap to a Lukas that is already running. There are no passwords.
struct SignInChoices: View {
    /// A separate computer login must never replace the chat session or change AI consent.
    var computerLogin: ((AppState.Candidate) -> Bool)? = nil
    @Environment(AppState.self) private var app
    @Environment(\.authorizationController) private var apple
    @Environment(\.webAuthenticationSession) private var browser
    @Environment(\.colorScheme) private var scheme
    @State private var sheet: AccountSheet.Start?
    @State private var problem: String?
    @State private var busy: Way?
    @State private var isOffline = false
    private enum Way { case apple, google, x }

    var body: some View {
        VStack(spacing: 11) {
            if let ways = app.offer?.signIn {
                Text(t("Signing in creates or opens a cloud account. Hareb Digital stores your login ID and any name or email shared. You decide separately whether to use AI.",
                       "Mit der Anmeldung öffnest oder erstellst du ein Cloud-Konto. Hareb Digital speichert die Anmelde-ID sowie übermittelte Namen und E-Mail-Adressen. Über KI entscheidest du gesondert."))
                    .font(.footnote).foregroundStyle(.muted)
                if ways.apple {
                    Button { run(.apple) } label: { label(t("Continue with Apple", "Mit Apple fortfahren"), busy == .apple) { Image(systemName: "apple.logo").font(.title3) } }
                        .buttonStyle(ActionButton(wide: true, color: scheme == .dark ? .black : .white, surface: scheme == .dark ? .white : .black)).accessibilityIdentifier("apple")
                }
                if ways.google != nil || ways.x != nil {
                    // Side by side, so that the page stays calm. One of them alone says the whole sentence.
                    let both = ways.google != nil && ways.x != nil
                    HStack(spacing: 11) {
                        if ways.google != nil {
                            let name = t("Continue with Google", "Mit Google fortfahren")
                            Button { run(.google) } label: { label(both ? "Google" : name, busy == .google) { Image("Google").resizable().frame(width: 19, height: 19) } }
                                .buttonStyle(.quietWide).accessibilityLabel(name).accessibilityIdentifier("google")
                        }
                        if ways.x != nil {
                            let name = t("Continue with X", "Mit X fortfahren")
                            Button { run(.x) } label: { label(both ? "X" : name, busy == .x) { Image("X").resizable().frame(width: 17, height: 17) } }
                                .buttonStyle(.quietWide).accessibilityLabel(name).accessibilityIdentifier("x")
                        }
                    }
                }
                if ways.email {
                    Button { problem = nil; open(.email) } label: { label(t("Continue with email", "Mit E-Mail fortfahren"), false) { Image(systemName: "envelope") } }
                        .buttonStyle(.quietWide).accessibilityIdentifier("email")
                }
            } else if isOffline {
                ProblemNote(text: t("Signing in is not possible right now. Check your connection.", "Die Anmeldung ist gerade nicht erreichbar. Prüfe deine Verbindung."), action: (t("Try again", "Nochmal"), { Task { await load() } }))
            } else {
                ProgressView().frame(height: 50)
            }
            if let problem { ProblemNote(text: problem) }
        }
        .disabled(busy != nil)
        .task { await load() }
        .sheet(item: $sheet) { AccountSheet(step: $0.step, computerLogin: computerLogin) }
    }

    private func label(_ text: String, _ isBusy: Bool, @ViewBuilder symbol: () -> some View) -> some View {
        HStack(spacing: 10) {
            if isBusy { ProgressView() } else { symbol().accessibilityHidden(true) }
            Text(text)
        }
    }

    private func load() async {
        isOffline = false
        do { try await app.loadOffer() } catch { isOffline = app.offer == nil && !(error is CancellationError) }
    }

    /// On the welcome page everything stays on one stage. Elsewhere it is a sheet.
    private func open(_ step: AccountSheet.Step) {
        // The conditions have been agreed to at the beginning.
        if computerLogin == nil, case .consent(let candidate) = step, app.account?.isLoose == true, candidate.account?.aiAllowed == nil { _ = app.accept(candidate); return }
        let start = AccountSheet.Start(step: step)
        if computerLogin == nil && app.service == nil { app.signIn = start } else { sheet = start }
    }

    private func run(_ way: Way) {
        busy = way
        problem = nil
        Task {
            defer { busy = nil }
            do {
                switch try await (way == .apple ? askApple() : way == .x ? askX() : askGoogle()) {
                case .signedIn(let token, _): open(.consent(try await app.check(session: token)))
                case .confirm(let email, let ticket): open(.code(email: email, ticket: ticket))
                }
            } catch { if !Self.isCancelled(error) { problem = Self.explain(error) } }
        }
    }

    private func askApple() async throws -> LukasCloud.Entry {
        let cloud = try Self.cloud(separate: computerLogin != nil), nonce = try await cloud.nonce()
        let person = try await AppleID.ask(apple, scopes: [.fullName, .email], nonce: nonce)
        guard let token = person.identityToken else { throw LukasError.notLukas }
        // Apple tells the name only the first time.
        return try await cloud.signIn(apple: String(decoding: token, as: UTF8.self), nonce: nonce, name: person.fullName?.formatted() ?? "")
    }

    private func askGoogle() async throws -> LukasCloud.Entry {
        let cloud = try Self.cloud(separate: computerLogin != nil), nonce = try await cloud.nonce()
        guard let client = app.offer?.signIn.google, let google = GoogleSignIn(client: client, nonce: nonce) else { throw LukasError.notLukas }
        let answer = try await browser.authenticate(using: google.url, callbackURLScheme: google.scheme)
        return try await cloud.signIn(google: google.token(from: answer), nonce: nonce)
    }

    private func askX() async throws -> LukasCloud.Entry {
        let cloud = try Self.cloud(separate: computerLogin != nil)
        guard let way = app.offer?.signIn.x else { throw LukasError.notLukas }
        let x = XSignIn(way), answer = try await browser.authenticate(using: x.url, callbackURLScheme: XSignIn.scheme)
        return try await cloud.signIn(x: x.code(in: answer), verifier: x.verifier)
    }

    static func cloud(separate: Bool = false) throws -> LukasCloud {
        // Whoever came by invitation or as a guest keeps their Lukas: the new way in is added to it.
        if !separate, let cloud = AppState.shared.cloud, AppState.shared.account?.isLoose == true { return cloud }
        guard let address = AppState.hosted else { throw LukasError.notLukas }
        return LukasCloud(address: address, language: AppLanguage.code)
    }

    static func isCancelled(_ error: any Error) -> Bool {
        error is CancellationError || (error as? ASAuthorizationError)?.code == .canceled || (error as? ASWebAuthenticationSessionError)?.code == .canceledLogin
    }

    static func explain(_ error: any Error) -> String {
        switch error as? LukasError {
        case .server(_, let message?): message
        case .offline: t("Lukas cannot be reached. Check your connection.", "Lukas ist nicht erreichbar. Prüfe deine Verbindung.")
        default: t("That did not work. Please try again.", "Das hat nicht geklappt. Bitte versuch es noch einmal.")
        }
    }
}

enum AppleID {
    @MainActor static func ask(_ controller: AuthorizationController, scopes: [ASAuthorization.Scope] = [], nonce: String? = nil) async throws -> ASAuthorizationAppleIDCredential {
        let request = ASAuthorizationAppleIDProvider().createRequest()
        request.requestedScopes = scopes
        // Apple sees only the fingerprint of the number.
        request.nonce = nonce.map(Fingerprint.hex)
        guard case .appleID(let person) = try await controller.performRequest(request) else { throw LukasError.notLukas }
        return person
    }
}

/// Straight into the app, as elsewhere: a few real questions first, and the sign-in when they are used up.
/// Where nobody can ask without an account, or this phone already did, one looks around with invented data.
struct LaterButton: View {
    @Environment(AppState.self) private var app
    @State private var problem: String?
    @State private var isBusy = false

    var body: some View {
        VStack(spacing: 6) {
            Button { goOn() } label: {
                HStack(spacing: 8) {
                    if isBusy { ProgressView() }
                    Text(t("Without signing in", "Ohne Anmeldung")).lineLimit(1).minimumScaleFactor(0.8)
                }
                .font(.subheadline.weight(.semibold)).foregroundStyle(.ink)
                .padding(.horizontal, 15).frame(minHeight: 44).background(.regularMaterial, in: .capsule).contentShape(.capsule)
            }
            .buttonStyle(.plain).disabled(isBusy)
            .accessibilityIdentifier(app.takesGuests ? "guest" : "demo")
            .alert(t("Guest access", "Gastzugang"), isPresented: Binding(get: { problem != nil }, set: { if !$0 { problem = nil } })) {
                Button(t("Just look around", "Nur umsehen")) { app.startDemo() }
                Button(t("Cancel", "Abbrechen"), role: .cancel) {}
            } message: { Text(problem ?? "") }
        }
    }

    private func goOn() {
        isBusy = true
        problem = nil
        Task {
            defer { isBusy = false }
            // The service may not have said yet whether it takes guests.
            try? await app.loadOffer()
            guard app.service == nil, app.signIn == nil else { return }
            guard app.takesGuests else { return app.startDemo() }
            do { app.signIn = .init(step: .consent(try await app.openAsGuest())) }
            catch { if !SignInChoices.isCancelled(error) { problem = SignInChoices.explain(error) } }
        }
    }
}

/// For somebody who looks around in the demo, whose questions are used up or whose session has ended.
struct SignInView: View {
    @Environment(AppState.self) private var app
    @Environment(\.dismiss) private var dismiss
    @State private var ownServer = false

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(spacing: 22) {
                    Portrait(size: 148).padding(.top, 18)
                    Text(app.isSignedOut ? t("Please sign in again", "Bitte melde dich neu an") : wasGuest ? t("Shall we go on?", "Machen wir weiter?") : t("Your own Lukas", "Dein eigener Lukas")).font(.title.weight(.heavy)).multilineTextAlignment(.center)
                    if wasGuest {
                        Text(t("Sign in, it is free. Your conversation stays, and so does what you have just written.", "Melde dich an, das kostet nichts. Dein Gespräch bleibt, und was du gerade geschrieben hast, auch."))
                            .foregroundStyle(.muted).multilineTextAlignment(.center)
                    }
                    SignInChoices()
                    if !app.isHosted {
                        Button(t("I have my own server", "Ich habe einen eigenen Server")) { ownServer = true }
                            .font(.footnote.weight(.medium)).buttonStyle(.plain).foregroundStyle(.glowText).frame(minHeight: 44)
                    }
                }
                .padding(.horizontal, 24)
            }
            .background(Color.paper).foregroundStyle(.ink)
            .toolbar { ToolbarItem(placement: .cancellationAction) { Button(wasGuest ? t("Not now", "Später") : t("Cancel", "Abbrechen")) { dismiss() }.accessibilityIdentifier("sign-in-later") } }
        }
        .sheet(isPresented: $ownServer) { ConnectView() }
    }

    private var wasGuest: Bool { !app.isSignedOut && app.account?.guest != nil }
}

/// E-mail address, code, consent: one sheet for the whole way.
struct AccountSheet: View {
    enum Step { case email, invite, code(email: String, ticket: String?), consent(AppState.Candidate) }
    struct Start: Identifiable { let id = UUID(); let step: Step }

    @Environment(AppState.self) private var app
    @Environment(\.dismiss) private var dismiss
    @State var step: Step
    var computerLogin: ((AppState.Candidate) -> Bool)? = nil
    /// Set when it lies on the welcome page and not in a sheet.
    var leave: (() -> Void)?
    @State private var email = ""
    @State private var code = ""
    @State private var problem: String?
    @State private var note: String?
    @State private var isBusy = false
    @FocusState private var isWriting: Bool

    var body: some View {
        NavigationStack {
            Group {
                switch step {
                case .email: page(t("What is your email address?", "Wie lautet deine E-Mail-Adresse?"), t("We send you a code. You need no password.", "Wir schicken dir einen Code. Ein Passwort brauchst du nicht.")) { emailField }
                case .code(let email, _): page(t("Enter the code", "Gib den Code ein"), t("It is in the email to \(email).", "Er steht in der E-Mail an \(email).")) { codeField(email) }
                case .invite: page(t("Welcome", "Schön, dass du kommst"), t("Enter the code from your invitation. It opens a new Lukas that belongs to you alone.", "Gib den Code aus deiner Einladung ein. Er öffnet einen neuen Lukas, der nur dir gehört.")) { inviteField }
                case .consent(let candidate):
                    if let computerLogin {
                        page(t("Link computer", "Rechner verbinden"),
                             t("Only the workspace will use this login. The chat stays on its current server.",
                               "Nur der Arbeitsplatz verwendet diese Anmeldung. Der Chat bleibt auf seinem aktuellen Server.")) {
                            Text(verbatim: candidate.account?.email ?? candidate.address.host)
                            Button(t("Add environment", "Umgebung hinzufügen")) {
                                if computerLogin(candidate) { close() }
                                else { problem = t("Could not link this account.", "Dieses Konto konnte nicht verbunden werden.") }
                            }.buttonStyle(.actionWide)
                        }
                    } else { ConsentView(candidate: candidate) { close() } }
                }
            }
            .transition(.push(from: .trailing))
            .animation(.smooth(duration: 0.4), value: number)
            .background(Color.paper)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button(t("Cancel", "Abbrechen")) { if case .consent(let candidate) = step { app.refuse(candidate) }; close() }
                }
            }
        }
        .interactiveDismissDisabled(number > 0)
    }

    private func close() { if let leave { leave() } else { dismiss() } }

    private var number: Int { switch step { case .email, .invite: 0; case .code: 1; case .consent: 2 } }

    private func page(_ title: String, _ text: String, @ViewBuilder field: () -> some View) -> some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 18) {
                Text(title).font(.title.weight(.heavy))
                Text(text).foregroundStyle(.muted)
                field()
                if let problem { ProblemNote(text: problem) }
                if let note { Text(note).font(.footnote).foregroundStyle(.muted) }
            }
            .frame(maxWidth: .infinity, alignment: .leading).padding(24)
        }
        .foregroundStyle(.ink).scrollDismissesKeyboard(.interactively)
        .onAppear { isWriting = true }
    }

    private var emailField: some View {
        VStack(spacing: 14) {
            TextField("name@example.com", text: $email)
                .keyboardType(.emailAddress).textContentType(.emailAddress).textInputAutocapitalization(.never).autocorrectionDisabled()
                .focused($isWriting).submitLabel(.continue).onSubmit { send(email) }
                .padding(.horizontal, 18).frame(minHeight: 54).background(Color.sunken, in: .capsule)
                .accessibilityLabel(t("Email address", "E-Mail-Adresse")).accessibilityIdentifier("email-address")
            Button { send(email) } label: { if isBusy { ProgressView() } else { Text(t("Send code", "Code senden")) } }
                .buttonStyle(.actionWide).disabled(isBusy || !email.contains("@")).accessibilityIdentifier("send-code")
        }
        .onChange(of: email) { old, new in problem = nil; app.welcomeFace = nil; Gaze.shared.typed(old, new) }
    }

    private var inviteField: some View {
        VStack(spacing: 14) {
            TextField("LUKAS-", text: $code, axis: .vertical)
                .textInputAutocapitalization(.characters).autocorrectionDisabled().keyboardType(.asciiCapable).focused($isWriting).submitLabel(.done)
                .font(.system(.title3, design: .monospaced, weight: .bold)).multilineTextAlignment(.center).padding(.horizontal, 18).padding(.vertical, 20)
                .background(Color.sunken, in: .rect(cornerRadius: 24, style: .continuous))
                .accessibilityLabel(t("Invitation code", "Einladungscode")).accessibilityIdentifier("invite-field")
            Button { redeem() } label: { if isBusy { ProgressView() } else { Text(t("Open my Lukas", "Meinen Lukas öffnen")) } }
                .buttonStyle(.actionWide).disabled(isBusy || code.isEmpty).accessibilityIdentifier("redeem")
        }
        .onChange(of: code) { _, new in
            problem = nil
            app.welcomeFace = nil
            // "Done" on the keyboard writes a line break here.
            if new.contains("\n") { code = new.replacing("\n", with: ""); redeem() }
        }
    }

    private func redeem() {
        guard !code.isEmpty else { return }
        let code = code
        work {
            guard case .signedIn(let token, _) = try await SignInChoices.cloud(separate: computerLogin != nil).signIn(invite: code) else { throw LukasError.notLukas }
            let candidate = try await app.check(session: token)
            isWriting = false
            step = .consent(candidate)
        }
    }

    private func codeField(_ email: String) -> some View {
        VStack(spacing: 14) {
            TextField("000000", text: $code)
                .keyboardType(.numberPad).textContentType(.oneTimeCode).focused($isWriting)
                .font(.system(.largeTitle, design: .rounded, weight: .bold)).monospacedDigit().tracking(8).multilineTextAlignment(.center)
                .frame(minHeight: 72).background(Color.sunken, in: .rect(cornerRadius: 24, style: .continuous))
                .accessibilityLabel(t("Code from the email", "Code aus der E-Mail")).accessibilityIdentifier("email-code")
            if isBusy { ProgressView() }
            HStack {
                Button(t("Send again", "Noch einmal senden")) { send(email) }
                Spacer()
                Button(t("Other address", "Andere Adresse")) { step = .email }
            }
            .font(.subheadline.weight(.semibold)).buttonStyle(.plain).foregroundStyle(.glowText).frame(minHeight: 44).disabled(isBusy)
        }
        // iOS fills in the code from the mail, then nobody has to tap anything.
        .onChange(of: code) { _, text in
            let digits = String(text.filter { $0.isASCII && $0.isNumber }.prefix(6))
            if digits != text { code = digits; return }
            // The field is emptied after a wrong code. The reason stays until the next key.
            if !digits.isEmpty { problem = nil; app.welcomeFace = nil }
            if digits.count == 6 { enter(email, digits) }
        }
    }

    private func send(_ address: String) {
        let address = address.trimmingCharacters(in: .whitespacesAndNewlines)
        work {
            try await SignInChoices.cloud(separate: computerLogin != nil).sendCode(to: address)
            if case .code = step { note = t("A new code is on its way.", "Ein neuer Code ist unterwegs.") } else { code = ""; step = .code(email: address, ticket: nil) }
        }
    }

    private func enter(_ email: String, _ digits: String) {
        var ticket: String?
        if case .code(_, let known) = step { ticket = known }
        work {
            do {
                guard case .signedIn(let token, _) = try await SignInChoices.cloud(separate: computerLogin != nil).signIn(email: email, code: digits, ticket: ticket) else { throw LukasError.notLukas }
                let candidate = try await app.check(session: token)
                isWriting = false
                if computerLogin == nil, app.account?.isLoose == true, candidate.account?.aiAllowed == nil { _ = app.accept(candidate); close() } else { step = .consent(candidate) }
            } catch { code = ""; throw error }
        }
    }

    private func work(_ job: @escaping @MainActor () async throws -> Void) {
        guard !isBusy else { return }
        isBusy = true
        problem = nil
        note = nil
        Task {
            defer { isBusy = false }
            do { try await job(); app.welcomeFace = .happy } catch { problem = SignInChoices.explain(error); app.welcomeFace = .sad }
        }
    }
}
