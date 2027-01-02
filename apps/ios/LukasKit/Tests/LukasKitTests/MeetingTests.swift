// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import Foundation
import Testing
@testable import LukasKit

@MainActor
struct MeetingTests {
    private func meeting() throws -> Meeting {
        // Nothing listens there, so everything that needs the server fails quickly.
        Meeting(cloud: LukasCloud(address: try ServerAddress("http://127.0.0.1:9"), token: "x", language: "de"), locale: Locale(identifier: "de_DE"))
    }

    @Test func oneAnswerOpensTheNextQuestion() throws {
        let meeting = try meeting()
        meeting.next()
        #expect(meeting.step == .name, "without a name it does not go on")
        meeting.skip()
        #expect(meeting.step == .name)
        meeting.name = "  Anna "
        meeting.next()
        #expect(meeting.step == .birthday && meeting.name == "Anna")
        meeting.birthday = "31021994"
        #expect(meeting.birthday == "31.02.1994" && meeting.isImpossibleDate)
        meeting.next()
        #expect(meeting.step == .birthday)
        meeting.skip()
        #expect(meeting.step == .use && meeting.birthday.isEmpty)
        meeting.choose(.private)
        #expect(meeting.step == .more && meeting.path == [.name, .birthday, .use, .more, .others])
        meeting.skip()
        #expect(meeting.step == .others)

        // An earlier answer can be changed, and that changes the way.
        meeting.change(.use)
        meeting.choose(.company)
        #expect(meeting.step == .company && meeting.answered == [.name, .birthday, .use])
        meeting.company = "Sonnig"
        meeting.next()
        #expect(meeting.step == .website)
        meeting.next()
        #expect(meeting.step == .more, "a company without a website goes on at once")
    }

    @Test func noFollowUpBeforeAnImportSucceeds() async throws {
        let form = try meeting()
        form.name = "Anna"
        form.next(); form.skip(); form.choose(.private); form.skip()
        form.chooseAnotherAI()
        #expect(form.step == .others && form.importStage == .first)
        form.take("- Anna mag Tee.")
        while form.isBusy { try await Task.sleep(for: .milliseconds(20)) }
        #expect(form.problem != nil && form.importStage == .first && form.taken == 0)
        #expect(!form.isDone && form.suggestions.isEmpty)
    }

    @Test func aPageHeCannotReadDoesNotHoldAnybodyUp() async throws {
        let meeting = try meeting()
        meeting.name = "Anna"
        meeting.next(); meeting.skip(); meeting.choose(.company); meeting.next()
        meeting.website = "sonnig.example"
        meeting.next()
        #expect(meeting.isBusy)
        while meeting.isBusy { try await Task.sleep(for: .milliseconds(20)) }
        #expect(meeting.problem != nil && meeting.step == .website)
        meeting.skip()
        #expect(meeting.step == .more && meeting.website == "sonnig.example" && meeting.problem == nil)
    }

    @Test func aJobSaysWhenItRuns() throws {
        func rhythm(_ days: [Int], _ language: String) throws -> String {
            let text = #"{"id":1,"title":"T","instruction":"I","time":"07:30","days":\#(days),"nextAt":null,"lastAt":null,"state":"","news":0,"conversationId":null}"#
            return try JSONDecoder().decode(LukasCloud.Job.self, from: Data(text.utf8)).rhythm(language)
        }
        #expect(try rhythm([], "de") == "Einmal um 07:30")
        #expect(try rhythm([5, 1, 2, 4, 3], "de") == "Werktags um 07:30")
        #expect(try rhythm([1, 2, 3, 4, 5, 6, 7], "en") == "Every day at 07:30")
        #expect(try rhythm([6, 7], "de") == "Am Wochenende um 07:30")
        #expect(try rhythm([1, 5], "en") == "Mon, Fri at 07:30")
    }

    @Test func aDayInTheOrderOfTheRegion() {
        let german = BirthdayText(locale: Locale(identifier: "de_DE")), american = BirthdayText(locale: Locale(identifier: "en_US")), now = Date(timeIntervalSince1970: 1_800_000_000)
        #expect(german.shaped("1") == "1" && german.shaped("17") == "17" && german.shaped("170") == "17.0" && german.shaped("17.05.19945") == "17.05.1994")
        #expect(american.shaped("05171994") == "05/17/1994")
        #expect(german.day("17.05.1994", now: now) == "1994-05-17" && american.day("05/17/1994", now: now) == "1994-05-17")
        #expect(german.day("29.02.2000", now: now) == "2000-02-29" && german.day("29.02.1900", now: now) == nil)
        for wrong in ["17.05.199", "00.05.1994", "17.13.1994", "17.05.1899", "17.05.2999", ""] { #expect(german.day(wrong, now: now) == nil, "\(wrong)") }
        #expect(german.example(day: "TT", month: "MM", year: "JJJJ") == "TT.MM.JJJJ" && american.example(day: "DD", month: "MM", year: "YYYY") == "MM/DD/YYYY")
    }

    @Test func restoreFormWithoutImportingOrSubmitting() throws {
        let form = try meeting()
        form.name = "Anna"
        form.next()
        form.birthday = "17051994"
        form.next()
        form.choose(.company)
        form.company = "Studio"
        form.next()
        form.website = "example.invalid"
        let stored = try JSONEncoder().encode(form.draft)
        let reopened = try meeting()
        reopened.resume(try JSONDecoder().decode(Meeting.Draft.self, from: stored))
        #expect(reopened.step == .website)
        #expect(reopened.answered == [.name, .birthday, .use, .company])
        #expect(reopened.draft == form.draft)
        #expect(reopened.suggestions.isEmpty && !reopened.isBusy && !reopened.isDone)
        #expect(reopened.taken == 0 && reopened.problem == nil)
        let changedRegion = Meeting(cloud: LukasCloud(address: try ServerAddress("http://127.0.0.1:9"),
            token: "x", language: "en"), locale: Locale(identifier: "en_US"))
        changedRegion.resume(form.draft)
        #expect(changedRegion.step == .birthday && changedRegion.birthday.isEmpty)
    }

    @Test func resumePrivateFormAfterSkippingBirthday() throws {
        let form = try meeting()
        form.name = "Anna"
        form.next()
        form.skip()
        form.choose(.private)
        form.more = "Short answers"
        let reopened = try meeting()
        reopened.resume(form.draft)
        #expect(reopened.step == .more && reopened.more == form.more)
        #expect(reopened.path == [.name, .birthday, .use, .more, .others])
        #expect(!reopened.isDone && !reopened.isBusy)
    }

    @Test func thePromptIsRecognizedWhenItComesBack() {
        for other in OtherAI.all { for german in [true, false] {
            #expect(OtherAI.isPrompt("\n" + other.prompt(german: german)))
            #expect(other.prompt(german: german).contains(german ? "Passwörter" : "passwords"))
        } }
        #expect(!OtherAI.isPrompt("- Du heißt Anna."))
        #expect(OtherAI.all.map(\.id) == ["ChatGPT", "Claude", "Gemini", "Other"])
    }
}
