// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import Foundation
import Observation

/// The first conversation between Lukas and a new person. One question opens the next. Only the name is
/// needed, and what Lukas picks up from a website or another AI is kept only after a look at it.
@MainActor @Observable
public final class Meeting {
    public enum Step: String, Sendable { case name, birthday, use, company, website, more, others }
    public enum ImportStage: String, Codable, Sendable { case first, askForMore, another }
    public struct Suggestion: Identifiable, Equatable, Sendable {
        public let id: Int
        public let text: String
        public var isKept = true
    }

    public private(set) var step = Step.name
    public var name = ""
    /// As somebody types it: 17.05.1994
    public var birthday = "" { didSet { let clean = birthdayText.shaped(birthday); if clean != birthday { birthday = clean } } }
    public private(set) var use: LukasCloud.Introduction.Use?
    public var company = ""
    public var website = ""
    /// Whatever else the person wants to tell.
    public var more = ""
    /// What Lukas understood, waiting for a look.
    public private(set) var suggestions: [Suggestion] = []
    public private(set) var isBusy = false
    public private(set) var problem: (any Error)?
    /// How much was taken over from other AIs.
    public private(set) var taken = 0
    public private(set) var importStage = ImportStage.first
    public private(set) var isDone = false
    public let birthdayText: BirthdayText
    private let cloud: LukasCloud

    public init(cloud: LukasCloud, name: String = "", locale: Locale = .current) {
        (self.cloud, self.name, birthdayText) = (cloud, name, BirthdayText(locale: locale))
    }

    public var path: [Step] { [.name, .birthday, .use] + (use == .company ? [.company, .website] : []) + [.more, .others] }
    public var answered: [Step] { Array(path.prefix { $0 != step }) }
    public var hasDate: Bool { birthdayText.day(birthday) != nil }
    /// All eight digits are there, but the calendar has no such day.
    public var isImpossibleDate: Bool { birthday.count == 10 && !hasDate }

    /// Resume the form only. Never persist pasted AI content, fetched suggestions,
    /// network requests, pending approvals, or an instruction to submit a step.
    public struct Draft: Codable, Equatable, Sendable {
        fileprivate let step, name, birthday, format: String
        fileprivate let use: String?
        fileprivate let company, website, more: String
        // Only the question to display, never the source, pasted text or selection.
        fileprivate let importStage: ImportStage?
    }

    private var dateFormat: String { birthdayText.example(day: "DD", month: "MM", year: "YYYY") }

    public var draft: Draft {
        Draft(step: step.rawValue, name: name, birthday: birthday, format: dateFormat,
              use: use?.rawValue, company: company, website: website, more: more,
              importStage: importStage == .first ? nil : importStage)
    }

    public func resume(_ saved: Draft) {
        guard step == .name, !isBusy, !isDone, let target = Step(rawValue: saved.step),
              target == .name || !Self.trimmed(saved.name).isEmpty else { return }
        let choice = saved.use.flatMap { LukasCloud.Introduction.Use(rawValue: $0) }
        if target == .company || target == .website { guard choice == .company else { return } }
        if target == .more || target == .others { guard choice != nil else { return } }
        name = saved.name
        company = saved.company
        website = saved.website
        more = saved.more
        use = choice
        importStage = saved.importStage ?? .first
        // Do not reinterpret a day/month pair after a change of region.
        if !saved.birthday.isEmpty && saved.format != dateFormat {
            birthday = ""
            step = target == .name ? .name : .birthday
        } else {
            birthday = saved.birthday
            step = target
        }
    }

    // MARK: The way

    /// "Done" on the keyboard, a full date or a tap on an answer.
    public func next() {
        guard !isBusy, !isDone, suggestions.isEmpty else { return }
        switch step {
        case .name: name = Self.trimmed(name); if name.isEmpty { return }
        case .birthday: if !hasDate { return }
        case .use: if use == nil { return }
        case .company: company = Self.trimmed(company)
        case .website:
            website = Self.trimmed(website)
            if !website.isEmpty { work { try await self.cloud.read(website: self.website) }; return }
        case .more:
            more = Self.trimmed(more)
        case .others: finish(); return
        }
        advance()
    }

    public func choose(_ use: LukasCloud.Introduction.Use) { self.use = use; if step == .use { next() } }

    /// Everything but the name can stay unsaid.
    public func skip() {
        guard !isBusy else { return }
        switch step {
        case .name, .use: return
        case .birthday: birthday = ""
        case .company: company = ""
        // A page he could not read is still the page of the company.
        case .website: if problem == nil { website = "" }
        case .more: more = ""
        case .others: finish(); return
        }
        suggestions = []
        advance()
    }

    /// Back to an earlier answer. The later ones stay filled in.
    public func change(_ step: Step) {
        guard !isBusy, answered.contains(step) else { return }
        (self.step, suggestions, problem) = (step, [], nil)
    }

    private func advance() {
        problem = nil
        if let place = path.firstIndex(of: step), place + 1 < path.count { step = path[place + 1] }
    }

    // MARK: What he picks up

    public func chooseAnotherAI() {
        guard step == .others, importStage == .askForMore, !isBusy, !isDone else { return }
        problem = nil
        importStage = .another
    }

    /// The answer of another AI.
    public func take(_ text: String) {
        guard step == .others, importStage != .askForMore, suggestions.isEmpty, !isBusy, !isDone else { return }
        work { try await self.cloud.take(memories: text) }
    }

    public func toggle(_ id: Int) { if let place = suggestions.firstIndex(where: { $0.id == id }) { suggestions[place].isKept.toggle() } }

    /// Keeps what is still ticked. Nothing ticked means nothing is kept.
    public func keep() {
        guard !isBusy, !suggestions.isEmpty else { return }
        let kept = suggestions.filter(\.isKept).map(\.text)
        run {
            if !kept.isEmpty { try await self.cloud.remember(kept) }
            self.suggestions = []
            if self.step == .website {
                self.advance()
            } else if !kept.isEmpty {
                self.taken += kept.count
                self.importStage = .askForMore
            }
        }
    }

    private func finish() {
        run {
            var person = LukasCloud.Introduction()
            person.name = self.name
            person.birthday = self.birthdayText.day(self.birthday) ?? ""
            person.use = self.use
            if self.use == .company { (person.company, person.website) = (self.company, self.website) }
            if !self.more.isEmpty { try await self.cloud.remember([self.more]); self.more = "" }
            try await self.cloud.introduce(person)
            self.isDone = true
        }
    }

    private func work(_ read: @escaping @MainActor () async throws -> [String]) {
        run {
            let found = try await read()
            self.suggestions = found.enumerated().map { Suggestion(id: $0.offset, text: $0.element) }
            if found.isEmpty { throw NothingFound() }
        }
    }
    private func run(_ job: @escaping @MainActor () async throws -> Void) {
        guard !isBusy else { return }
        (isBusy, problem) = (true, nil)
        Task {
            defer { isBusy = false }
            do { try await job() } catch { problem = error }
        }
    }

    public struct NothingFound: Error {}
    private static func trimmed(_ text: String) -> String { text.trimmingCharacters(in: .whitespacesAndNewlines) }
}

/// A day typed on the number pad, in the order of the region: 17.05.1994 or 05/17/1994.
public struct BirthdayText: Sendable {
    private let order: [Character]
    public let separator: String

    public init(locale: Locale) {
        let pattern = DateFormatter.dateFormat(fromTemplate: "ddMMyyyy", options: 0, locale: locale) ?? "dd.MM.yyyy"
        var order: [Character] = []
        for letter in pattern where "dMy".contains(letter) && !order.contains(letter) { order.append(letter) }
        self.order = order.count == 3 ? order : ["d", "M", "y"]
        separator = pattern.first { ".-/".contains($0) }.map(String.init) ?? "."
    }

    /// What to type, in the letters of the language.
    public func example(day: String, month: String, year: String) -> String {
        order.map { $0 == "d" ? day : $0 == "M" ? month : year }.joined(separator: separator)
    }

    public func shaped(_ text: String) -> String {
        var digits = Substring(String(text.filter { $0.isASCII && $0.isNumber }.prefix(8))), parts: [Substring] = []
        for part in order where !digits.isEmpty { parts.append(digits.prefix(part == "y" ? 4 : 2)); digits = digits.dropFirst(part == "y" ? 4 : 2) }
        return parts.joined(separator: separator)
    }

    /// 1994-05-17, or nil while it is no day somebody can be born on.
    public func day(_ text: String, now: Date = .now) -> String? {
        let parts = text.components(separatedBy: separator)
        guard text.count == 10, parts.count == 3 else { return nil }
        let values = Dictionary(uniqueKeysWithValues: zip(order, parts.map { Int($0) ?? 0 }))
        guard let day = values["d"], let month = values["M"], let year = values["y"], year >= 1900 else { return nil }
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = .gmt
        let wanted = DateComponents(year: year, month: month, day: day)
        guard let date = calendar.date(from: wanted), date <= now, calendar.dateComponents([.year, .month, .day], from: date) == wanted else { return nil }
        func two(_ number: Int) -> String { number < 10 ? "0\(number)" : "\(number)" }
        return "\(year)-\(two(month))-\(two(day))"
    }
}

/// An AI app somebody may have used before, and what to ask it.
public struct OtherAI: Identifiable, Equatable, Sendable {
    public let id: String
    /// nil: any other one.
    public let name: String?
    public let page: URL?
    /// How it looks things up about the person before it answers.
    private let looks: (english: String, german: String)

    public static let all = [
        OtherAI(id: "ChatGPT", name: "ChatGPT", page: URL(string: "https://chatgpt.com/"),
                looks: ("Go through your saved memories and what you know from our previous chats, including projects.", "Geh deine gespeicherten Erinnerungen durch und alles, was du aus unseren bisherigen Chats weißt, auch aus Projekten.")),
        OtherAI(id: "Claude", name: "Claude", page: URL(string: "https://claude.ai/new"),
                looks: ("Go through your memory and search our previous chats before you answer, including projects.", "Geh dein Gedächtnis durch und durchsuche unsere bisherigen Chats, bevor du antwortest, auch in Projekten.")),
        OtherAI(id: "Gemini", name: "Gemini", page: URL(string: "https://gemini.google.com/app"),
                looks: ("Go through the info I asked you to save and what you know from our previous chats.", "Geh die Infos durch, die du für mich gespeichert hast, und alles, was du aus unseren bisherigen Chats weißt.")),
        OtherAI(id: "Other", name: nil, page: nil,
                looks: ("Go through your memory and what you know from our previous conversations.", "Geh dein Gedächtnis durch und alles, was du aus unseren bisherigen Gesprächen weißt.")),
    ]
    public static func == (one: OtherAI, other: OtherAI) -> Bool { one.id == other.id }

    /// One line per fact, so that the answer can be taken apart without another model reading it.
    public func prompt(german: Bool) -> String {
        german ? """
        Ich möchte mitnehmen, was du über mich weißt. \(looks.german)

        Schreib alles auf, so vollständig wie möglich:
        - Eine Angabe pro Zeile, jede Zeile beginnt mit "- " und ist für sich allein verständlich.
        - Überschriften: Persönliches, Beruf & Firma, Projekte (mit Stand und nächsten Schritten), laufende Themen, Vorlieben & Arbeitsweise, wichtige Personen, Sonstiges.
        - Nur, was du wirklich weißt. Nichts erfinden, nichts vermuten.
        - Keine Passwörter, Zugangsdaten, Konto- oder Kartennummern.
        - Ohne Einleitung und Schlusswort, nur die Liste.
        """ : """
        I want to take along what you know about me. \(looks.english)

        Write down everything, as completely as you can:
        - One fact per line. Every line starts with "- " and makes sense on its own.
        - Headings: Personal, Work & company, Projects (with status and next steps), Current topics, Preferences & way of working, Important people, Other.
        - Only what you really know. Invent nothing, assume nothing.
        - No passwords, sign-in details, account or card numbers.
        - No introduction and no closing words, only the list.
        """
    }
    /// Somebody copied the question and pasted it here before the other AI had answered.
    public static func isPrompt(_ text: String) -> Bool {
        all.contains { other in [true, false].contains { text.contains(other.prompt(german: $0).prefix(48)) } }
    }
}
