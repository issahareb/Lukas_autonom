// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import Foundation
import Testing
@testable import LukasKit

private let cloud = ProcessInfo.processInfo.environment["LUKAS_TEST_CLOUD"]
private let mailbox = ProcessInfo.processInfo.environment["LUKAS_TEST_MAIL"] ?? ""

#if canImport(CryptoKit)
struct GoogleSignInTests {
    @Test func theBrowserAsksForExactlyThisApp() throws {
        let google = try #require(GoogleSignIn(client: "12-abc.apps.googleusercontent.com", nonce: "number"))
        let items = try #require(URLComponents(url: google.url, resolvingAgainstBaseURL: false)?.queryItems)
        let query = Dictionary(uniqueKeysWithValues: items.map { ($0.name, $0.value ?? "") })
        #expect(google.url.host() == "accounts.google.com" && google.scheme == "com.googleusercontent.apps.12-abc")
        #expect(query["redirect_uri"] == "com.googleusercontent.apps.12-abc:/oauth2redirect" && query["code_challenge_method"] == "S256")
        #expect(query["nonce"] == Fingerprint.hex("number"))
        #expect(query["code_challenge"]?.count == 43)

        // Only the answer to this very question counts.
        let state = try #require(query["state"])
        #expect(try google.code(in: #require(URL(string: "\(google.scheme):/oauth2redirect?state=\(state)&code=4%2Fab"))) == "4/ab")
        #expect(throws: LukasError.notLukas) { try google.code(in: #require(URL(string: "\(google.scheme):/oauth2redirect?state=other&code=4"))) }
        #expect(throws: CancellationError.self) { try google.code(in: #require(URL(string: "\(google.scheme):/oauth2redirect?state=\(state)&error=access_denied"))) }
    }

    @Test func aStrangeClientIsRefused() {
        #expect(GoogleSignIn(client: "https://example.com", nonce: "n") == nil)
        #expect(GoogleSignIn(client: ".apps.googleusercontent.com", nonce: "n") == nil)
        #expect(GoogleSignIn(client: "a b.apps.googleusercontent.com", nonce: "n") == nil)
    }

    @Test func xIsAskedForTheNameOnlyAndReturnsOverTheServer() throws {
        let x = XSignIn(.init(client: "x-client-0123", redirect: "https://lukas.example.com/api/cloud/x/callback"))
        let items = try #require(URLComponents(url: x.url, resolvingAgainstBaseURL: false)?.queryItems)
        let query = Dictionary(uniqueKeysWithValues: items.map { ($0.name, $0.value ?? "") })
        #expect(x.url.host() == "x.com" && query["redirect_uri"] == "https://lukas.example.com/api/cloud/x/callback" && query["scope"] == "tweet.read users.read")
        #expect(x.verifier.count == 43 && query["code_challenge"]?.count == 43 && query["code_challenge"] != x.verifier)
        let state = try #require(query["state"])
        #expect(try x.code(in: #require(URL(string: "lukas://x?state=\(state)&code=c%2F1"))) == "c/1")
        #expect(throws: LukasError.notLukas) { try x.code(in: #require(URL(string: "lukas://x?state=other&code=1"))) }
        #expect(throws: CancellationError.self) { try x.code(in: #require(URL(string: "lukas://x?state=\(state)&error=access_denied"))) }
    }

    @Test func theFingerprintIsTheOneOfTheServer() {
        // The example of FIPS 180-2.
        #expect(Fingerprint.hex("abc") == "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad")
    }
}
#endif

/// Against the real hosted service with a simulated model and mailbox, see apps/ios/scripts/live-check.mjs --cloud.
@MainActor @Suite(.serialized, .enabled(if: cloud != nil, "Needs LUKAS_TEST_CLOUD"))
struct HostedServer {
    private func service(_ token: String? = nil) throws -> LukasCloud { LukasCloud(address: try ServerAddress(#require(cloud)), token: token, language: "de") }
    private func wait(_ what: String, seconds: Double = 30, _ condition: () -> Bool) async {
        let end = Date.now.addingTimeInterval(seconds)
        while !condition(), Date.now < end { try? await Task.sleep(for: .milliseconds(30)) }
        #expect(condition(), "\(what) did not happen")
    }
    private func signIn(_ email: String) async throws -> (token: String, isNew: Bool) {
        try? FileManager.default.removeItem(atPath: mailbox)
        try await service().sendCode(to: email)
        var code = ""
        await wait("the mail") { code = (try? String(contentsOfFile: mailbox, encoding: .utf8)) ?? ""; return code.count == 6 }
        guard case .signedIn(let token, let isNew) = try await service().signIn(email: email, code: code) else { throw LukasError.notLukas }
        return (token, isNew)
    }

    @Test func whatIsOnOfferNeedsNoAccount() async throws {
        let offer = try await service().offer()
        #expect(offer.signIn.email && offer.signIn.apple && offer.signIn.guest == 2 && offer.signIn.google == nil && offer.signIn.x == nil && !offer.signIn.isEmpty)
        #expect(offer.plans.map(\.name) == ["free", "pro", "max"])
        #expect(offer.plan(of: "digital.hareb.lukas.pro.year")?.title == "Pro")
        #expect(offer.plan(of: "something.else") == nil)
        #expect(offer.plans[1].factor > 1 && offer.plans[1].storage > offer.plans[0].storage && offer.plans[2].atOnce > offer.plans[0].atOnce)
        #expect(offer.plans[0].jobs == 0 && offer.plans[1].jobs == 10 && offer.plans.map(\.searches) == [0, 300, 500])
        #expect(offer.plans.allSatisfy { $0.computer == false }, "no computers are connected to this test service")
        #expect(try await service().nonce().count > 20)
    }

    /// The start page shows the ways in at once, before the server has answered again.
    @Test func theOfferCanBeKept() async throws {
        let offer = try await service().offer()
        #expect(try JSONDecoder().decode(LukasCloud.Offer.self, from: JSONEncoder().encode(offer)) == offer)
    }

    @Test func aKeyOfOnesOwnIsLookedAtBeforeItIsKept() async throws {
        let cloud = try service(await signIn("schluessel@example.com").token)
        #expect(try await cloud.account().ownKeys == [])
        await #expect(throws: LukasError.server(status: 422, message: "Das sieht nicht nach einem API-Schlüssel von OpenAI aus. Kopiere ihn bitte vollständig.")) { _ = try await cloud.save(key: "hallo", of: .openai) }
        #expect(try await cloud.ownKeys().isEmpty)
        #expect(try await cloud.removeKey(of: .anthropic).isEmpty)
    }

    @Test func aWrongCodeSaysSo() async throws {
        try await service().sendCode(to: "falsch@example.com")
        await #expect(throws: LukasError.server(status: 401, message: "Das passt nicht. Bitte prüfe deine Eingabe.")) {
            try await service().signIn(email: "falsch@example.com", code: "wrong")
        }
        await #expect(throws: LukasError.server(status: 400, message: "Das ist keine gültige E-Mail-Adresse.")) { try await service().sendCode(to: "keine Adresse") }
        await #expect(throws: LukasError.unauthorized) { try await service("not-a-session").account() }
    }

    @Test func anAccountFromTheFirstCodeToItsEnd() async throws {
        let (token, isNew) = try await signIn("anna@example.com")
        #expect(isNew)
        let mine = try service(token), account = try await mine.account()
        #expect(account.email == "anna@example.com" && account.isFree && account.title == "Free" && account.signIn == ["email"])

        // The chat is the same one as with a server of one's own.
        let lukas = HTTPLukas(address: mine.address, code: token, language: "de", zone: .current)
        #expect(try await lukas.providers().isEmpty, "only an own model answers here")
        let chat = ChatModel(service: lukas, language: "de")
        chat.draft = "Sag Hallo"
        chat.send()
        await wait("the answer") { !chat.isBusy }
        #expect(chat.problem == nil && chat.messages.map(\.role) == [.user, .assistant])
        #expect(chat.messages.last?.content.contains("Größe und Umlaute") == true && chat.messages.last?.tip == nil)

        // A demanding task on the free plan gets an honest word, and it stays with the answer.
        chat.draft = "Programmiere mir einen vollständigen Compiler in Rust mit Lexer, Parser, Typprüfung, LLVM-Backend und Tests für alle Module."
        chat.send()
        await wait("the hint") { chat.turn?.tip != nil || chat.messages.last?.tip != nil }
        #expect(chat.problem == nil)
        await wait("the second answer") { !chat.isBusy }
        #expect(chat.messages.last?.tip?.contains("Pro") == true)

        let usage = try #require(try await lukas.usage(since: Calendar.current.startOfDay(for: .now)))
        #expect(usage.plan?.name == "Free" && usage.plan?.week != nil && usage.plan?.month == nil && usage.credits.isEmpty)
        #expect(try await lukas.notices().isEmpty)
        #expect(try await lukas.approvals(conversation: nil).isEmpty)
        #expect(try await mine.facts().isEmpty)
        #expect(try await String(decoding: mine.export(), as: UTF8.self).contains("Sag Hallo"))
        await #expect(throws: LukasError.self) { try await mine.claim(purchase: "not.from.apple") }

        // News need a yes here and one from the mailbox.
        #expect(account.news == true)
        let before = try await mine.news()
        #expect(before.possible && !before.ask && before.state == .off && before.email == "anna@example.com" && before.question?.no.isEmpty == false)
        #expect(try await mine.answer(news: .yes).state == .waiting)
        await #expect(throws: LukasError.self) { try await mine.newsMails() }
        #expect(try await mine.answer(news: .no).state == .off)

        // Signing in again finds the same account. After the deletion nothing is left of it.
        let again = try await signIn("anna@example.com")
        #expect(!again.isNew)
        #expect(try await service(again.token).account().id == account.id)
        #expect(try await mine.deleteAccount(appleCode: nil) == false)
        await #expect(throws: LukasError.unauthorized) { try await service(again.token).account() }
        #expect(try await signIn("bert@example.com").isNew)
    }

    /// The owner writes to everybody, but reads it first.
    private func news(of owner: LukasCloud) async throws {
        #expect(try await owner.newsMails().readers == 0)
        var draft = LukasCloud.NewsDraft()
        #expect(!draft.isComplete)
        (draft.subject, draft.text) = ("Idee", "Hallo")
        #expect(draft.isComplete)
        draft.subjectEn = "Idea"
        #expect(!draft.isComplete)
        draft.textEn = "Hello"
        let mail = try await owner.save(news: draft, as: nil)
        #expect(mail.draft == draft && mail.state == .draft && !mail.tested && mail.reached == 0)
        await #expect(throws: LukasError.server(status: 409, message: "Schick die Mail zuerst als Test an dich und lies sie dort. Danach geht sie raus.")) { try await owner.send(newsMail: mail.id) }
        try await owner.test(newsMail: mail.id)
        #expect(try await owner.newsMails().mails.first?.tested == true)
        draft.text = "Hallo zusammen"
        #expect(try await owner.save(news: draft, as: mail.id).tested == false)
        try await owner.delete(newsMail: mail.id)
        #expect(try await owner.newsMails().mails.isEmpty)
    }

    @Test func anInvitedFriendGetsALukasOfTheirOwn() async throws {
        #expect(try await service().offer().signIn.invite == true)
        let owner = try service(try await signIn("chef@example.com").token)
        #expect(try await owner.account().owner == true)
        try await news(of: owner)
        let made = try await owner.invite(note: "Mara")
        #expect(made.invite.state == .open && made.invite.note == "Mara" && made.invite.days == 30)
        #expect(made.invite.plan == .pro)
        #expect(made.invite.usd == 11.6)
        #expect(made.invite.spent == 0)

        guard case .signedIn(let token, true) = try await service().signIn(invite: made.code) else { throw LukasError.notLukas }
        let friend = try service(token), account = try await friend.account()
        #expect(account.plan == "pro" && account.isLoose && account.invited == true && account.met == false && account.renews == nil && account.owner == false)
        await #expect(throws: LukasError.self) { try await service().signIn(invite: made.code) }
        await #expect(throws: LukasError.self) { try await friend.invites() }
        #expect(try await owner.invites().first?.state == .active)

        // They get to know each other.
        let meeting = Meeting(cloud: friend, name: account.name, locale: Locale(identifier: "de_DE"))
        meeting.name = "Mara"
        meeting.next()
        meeting.birthday = "17051994"
        meeting.next()
        meeting.choose(.private)
        meeting.more = "Ich mag kurze Antworten."
        meeting.next()
        meeting.take("## Projekte\n- Mara baut ein Gartenhaus.\n- Mara lernt Gitarre.\n- WLAN-Passwort: sonne")
        await wait("the suggestions") { !meeting.isBusy }
        #expect(meeting.suggestions.map(\.text) == ["Mara baut ein Gartenhaus.", "Mara lernt Gitarre."])
        #expect(try await friend.facts().isEmpty)
        meeting.toggle(1)
        meeting.keep()
        await wait("the memory") { !meeting.isBusy }
        #expect(meeting.taken == 1 && meeting.suggestions.isEmpty && meeting.step == .others)
        #expect(meeting.importStage == .askForMore && !meeting.isDone)
        meeting.take("- An old paste must not start a new import.")
        #expect(!meeting.isBusy && meeting.suggestions.isEmpty)
        let draftData = try JSONEncoder().encode(meeting.draft)
        #expect(!String(decoding: draftData, as: UTF8.self).contains("Gartenhaus"))
        let restored = Meeting(cloud: friend, locale: Locale(identifier: "de_DE"))
        restored.resume(try JSONDecoder().decode(Meeting.Draft.self, from: draftData))
        #expect(restored.step == .others && restored.importStage == .askForMore)
        #expect(restored.suggestions.isEmpty && !restored.isBusy && !restored.isDone)

        meeting.chooseAnotherAI()
        #expect(meeting.importStage == .another && meeting.suggestions.isEmpty)
        meeting.take("- Mara spielt Tennis.")
        await wait("an optional entry") { !meeting.isBusy }
        meeting.toggle(0)
        meeting.keep()
        await wait("nothing selected") { !meeting.isBusy }
        #expect(meeting.importStage == .another && meeting.taken == 1)
        meeting.take("- Mara näht gern.")
        await wait("another AI") { !meeting.isBusy }
        #expect(meeting.suggestions.map(\.text) == ["Mara näht gern."])
        meeting.keep()
        await wait("the next memory") { !meeting.isBusy }
        #expect(meeting.importStage == .askForMore && meeting.taken == 2 && !meeting.isDone)
        meeting.next()
        await wait("the end") { meeting.isDone }
        let known = try await friend.account()
        #expect(known.name == "Mara" && known.met == true)
        #expect(try await Set(friend.facts().map(\.text)) == ["Mara baut ein Gartenhaus.", "Mara näht gern.", "Ich mag kurze Antworten."])

        // A later import is independent of the introduction. Only explicitly chosen lines arrive.
        var draft = try MemoryDraft("Mara mag Tee.\nMara mag Kaffee.\nIch mag kurze Antworten.")
        draft.choose(0, true)
        draft.choose(2, true)
        #expect(try await friend.importMemories(draft) == 1)
        #expect(try await friend.importMemories(draft) == 0)
        #expect(try await Set(friend.facts().map(\.text)) == ["Mara baut ein Gartenhaus.", "Mara näht gern.", "Ich mag kurze Antworten.", "Mara mag Tee."])
        #expect(try await friend.account().met == true)
        #expect(try await owner.facts().allSatisfy { $0.text != "Mara mag Tee." })
        let added = try #require(try await friend.facts().first { $0.text == "Mara mag Tee." })
        try await friend.forget(fact: added.id)

        // Work at a fixed time is planned in the chat and ends with one tap.
        let chat = ChatModel(service: HTTPLukas(address: friend.address, code: token, language: "de", zone: .current), language: "de")
        chat.draft = "Such mir jeden Morgen die Nachrichten"
        chat.send()
        await wait("the plan") { !chat.isBusy }
        let job = try #require(try await friend.jobs().first)
        #expect(job.title == "Morgennachrichten" && job.rhythm("de") == "Werktags um 07:00" && job.state.isEmpty && job.news == 0 && job.conversationId == nil)
        #expect(try #require(job.nextAt) > .now)
        #expect(try await owner.jobs().isEmpty)
        try await friend.delete(job: job.id)
        #expect(try await friend.jobs().isEmpty)

        // Signing in later keeps all of it.
        var code = ""
        try? FileManager.default.removeItem(atPath: mailbox)
        try await friend.sendCode(to: "mara@example.com")
        await wait("the mail") { code = (try? String(contentsOfFile: mailbox, encoding: .utf8)) ?? ""; return code.count == 6 }
        guard case .signedIn(let kept, _) = try await friend.signIn(email: "mara@example.com", code: code) else { throw LukasError.notLukas }
        let same = try await service(kept).account()
        #expect(same.id == account.id && !same.isLoose && same.plan == "pro")

        try await owner.end(invite: made.invite.id)
        #expect(try await service(kept).account().isFree)
        #expect(try await owner.invites().first?.state == .ended)
        let premium = try await owner.invite(note: "Max trial", plan: .max)
        #expect(premium.invite.plan == .max)
        guard case .signedIn(let another, true) = try await service().signIn(invite: premium.code) else { throw LukasError.notLukas }
        #expect(try await service(another).account().plan == "max")
        try await owner.end(invite: premium.invite.id)
        #expect(try await service(another).account().isFree)
    }

    @Test func aGuestAsksFirstAndSignsInLater() async throws {
        await #expect(throws: LukasError.self) { try await service().signIn(device: Data()) }
        guard case .signedIn(let token, true) = try await service().signIn(device: Data("a device that Apple knows".utf8)) else { throw LukasError.notLukas }
        let guest = try service(token), account = try await guest.account()
        #expect(account.guest == 2 && account.isLoose && account.isFree && account.invited == false)
        let chat = ChatModel(service: HTTPLukas(address: guest.address, code: token, language: "de"), language: "de")
        for text in ["Hallo", "Und noch etwas"] {
            chat.draft = text
            chat.send()
            await wait("the answer") { !chat.isBusy && chat.messages.last?.role == .assistant }
        }
        #expect(try await guest.account().guest == 0)
        chat.draft = "Eine dritte Frage"
        chat.send()
        await wait("the refusal") { !chat.isBusy && chat.problem != nil }
        guard case .notSent(let error)? = chat.problem else { Issue.record("sent anyway"); return }
        #expect(error.isPlanLimit && chat.draft == "Eine dritte Frage")

        var code = ""
        try? FileManager.default.removeItem(atPath: mailbox)
        try await guest.sendCode(to: "gerda@example.com")
        await wait("the mail") { code = (try? String(contentsOfFile: mailbox, encoding: .utf8)) ?? ""; return code.count == 6 }
        guard case .signedIn(let kept, _) = try await guest.signIn(email: "gerda@example.com", code: code), let id = chat.conversationId else { throw LukasError.notLukas }
        let known = try await service(kept).account()
        #expect(known.id == account.id && known.guest == nil && !known.isLoose)
        let again = ChatModel(service: HTTPLukas(address: guest.address, code: kept, language: "de"), conversationId: id, language: "de")
        await again.load()
        #expect(again.messages.count == 4)
    }

    @Test func hisLukasRingsThePhone() async throws {
        guard case .signedIn(let token, _) = try await service().signIn(device: Data("another device".utf8)) else { throw LukasError.notLukas }
        let cloud = try service(token), phone = Data(repeating: 10, count: 32)
        // The service asks Apple in the background whether its key is good.
        for _ in 0..<100 { if try await cloud.offer().push == true { break }; try await Task.sleep(for: .milliseconds(100)) }
        let ticket = try await cloud.register(phone: phone, ticket: nil)
        #expect(try await cloud.register(phone: phone, ticket: ticket) == ticket)
        let lukas = HTTPLukas(address: cloud.address, code: token, language: "de"), talk = try await lukas.createConversation(title: "Neu")
        try await lukas.ring(ticket)
        try await lukas.ring(ticket, whenAnsweredIn: talk.id)
        await #expect(throws: LukasError.self) { try await lukas.ring(ticket, whenAnsweredIn: 999_999) }
        try await cloud.forget(ticket: ticket)
        await #expect(throws: LukasError.self) { try await lukas.ring(ticket) }
    }

    @Test func signingOutEndsTheSession() async throws {
        let (token, _) = try await signIn("carla@example.com")
        try await service(token).signOut()
        await #expect(throws: LukasError.unauthorized) { try await service(token).account() }
    }
}

extension HostedServer {
    @Test func manualNumberApplication() async throws {
        let owner = try service(try await signIn("chef@example.com").token)
        let user = try service(try await signIn("line-\(UUID().uuidString)@example.com").token)
        #expect(try await user.account().phoneRequests == true)
        #expect(try await user.numberRequest() == nil)
        let first = try await user.requestNumber(country: "DE", area: "0201")
        #expect(first.status == .pending && !first.canApply && first.account == nil)
        await #expect(throws: LukasError.self) { try await user.pendingNumbers() }
        try await user.cancelNumberRequest(first.id)
        #expect(try await user.numberRequest()?.status == .cancelled)
        let second = try await user.requestNumber(country: "DE", area: "")
        let pending = try await owner.pendingNumbers()
        #expect(pending.contains { $0.id == second.id && $0.account != nil })
        try await owner.resolveNumber(second.id, verifiedNumber: nil)
        #expect(try await user.numberRequest()?.status == .declined)
        let third = try await user.requestNumber(country: "US", area: "202")
        try await owner.resolveNumber(third.id, verifiedNumber: "+12025550187")
        let assigned = try await user.numberRequest()
        #expect(assigned?.number == "+12025550187" && assigned?.status == .assigned)
        _ = try await user.deleteAccount(appleCode: nil)
    }
}

@Suite struct NumberStatusTests {
    @Test func reapplicationRequiresATerminalUnassignedRequest() throws {
        for status in ["pending", "cancelled", "declined", "assigned"] {
            let data = Data(#"{"id":"00000000-0000-4000-8000-000000000001","status":"\#(status)","country":"DE","area":""}"#.utf8)
            let item = try JSONDecoder().decode(LukasCloud.NumberRequest.self, from: data)
            #expect(item.canApply == (status == "cancelled" || status == "declined"))
        }
    }
}
