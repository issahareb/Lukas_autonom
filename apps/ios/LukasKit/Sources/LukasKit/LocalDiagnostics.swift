// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import Foundation
import Observation

/// The only data that can reach the voluntary session journal. No associated
/// values, free text, URLs, identifiers, screen contents or exact timestamps.
public enum FlowEvent: String, Sendable {
    case reviewRequested, workflowOffered, workflowSaved, templateOpened, templateCopied, templateStarted, plansLimit, plansAccount, plansUsage, plansTip, plansClosed, billingMonth, billingYear, purchaseStarted, purchasePending, purchaseCancelled, purchaseCompleted, purchaseFailed
    case started, answerSaved, stopRequested, leftWhileBusy, reconnecting, unconfirmed, failed
    case uploadStarted, uploaded, uploadFailed, approvalFailed
}

@MainActor @Observable
public final class LocalDiagnostics {
    public struct Step: Equatable, Sendable {
        public let event: FlowEvent
        public let seconds: Int
    }

    public private(set) var steps: [Step] = []
    public private(set) var enabled = false
    @ObservationIgnored private var start: Duration = .zero
    @ObservationIgnored private let clock: () -> Duration

    public init() {
        let origin = ContinuousClock.now
        clock = { origin.duration(to: .now) }
    }

    init(clock: @escaping () -> Duration) { self.clock = clock }

    public func enable(_ value: Bool) {
        enabled = value
        erase()
    }

    public func erase() {
        steps.removeAll()
        start = clock()
    }

    // Independent of the on-device diagnostic journal. Only the opt-in
    // session recorder accepts these typed events during an active grant.
    @ObservationIgnored public var onEvent: (@MainActor (FlowEvent) -> Void)?
    public func record(_ event: FlowEvent) {
        onEvent?(event)
        guard enabled else { return }
        let seconds = max(0, Int((clock() - start).components.seconds))
        if steps.count == 60 { steps.removeFirst() }
        steps.append(Step(event: event, seconds: seconds))
    }

    /// The user can inspect the complete payload before opening the share sheet.
    public var report: String {
        steps.map { "+\($0.seconds)s  \($0.event.rawValue)" }.joined(separator: "\n")
    }
}

/// No ratings or feedback feed this decision. The system controls whether
/// anything is shown. Only the version and date of an attempt persist.
@MainActor
public final class ReviewCadence {
    private let defaults: UserDefaults
    private var answers = 0
    private let versionKey = "appReview.attemptedVersion"
    private let dateKey = "appReview.attemptedAt"
    public init(defaults: UserDefaults = .standard) { self.defaults = defaults }
    public func resetSession() { answers = 0 }
    /// Only a new reply can start a quiet period. Merely returning to a
    /// conversation or closing a sheet must never schedule a prompt.
    public func consider(from previous: Int, to current: Int, eligible: Bool) -> Bool {
        guard eligible, current > previous else { return false }
        answers = min(answers + 1, 3)
        return answers == 3
    }


    public func claim(version: String, now: Date = Date()) -> Bool {
        guard answers >= 3, !version.isEmpty, defaults.string(forKey: versionKey) != version else { return false }
        if let last = defaults.object(forKey: dateKey) as? Date, now.timeIntervalSince(last) < 120 * 86400 { return false }
        defaults.set(version, forKey: versionKey)
        defaults.set(now, forKey: dateKey)
        answers = 0
        return true
    }
}
