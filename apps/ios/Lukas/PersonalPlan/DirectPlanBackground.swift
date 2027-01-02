// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
@preconcurrency import BackgroundTasks
import UIKit

/// Temporary execution time for one user-started turn. The scheduler cannot
/// reconstruct a prompt, start a second request or resume after termination.
@MainActor
final class DirectPlanBackground {
    private var brief = UIBackgroundTaskIdentifier.invalid
    private var continued: BGTask?
    private var pending: String?
    private var completed = 0
    private var finished = false
    private let stop: @MainActor () -> Void
    var granted: Bool { !finished && (brief != .invalid || continued != nil) }

    init(turn: UUID, stop: @escaping @MainActor () -> Void) {
        self.stop = stop
        brief = UIApplication.shared.beginBackgroundTask(withName: "Lukas.DirectPlan") { [weak self] in
            Task { @MainActor in
                guard let self, self.brief != .invalid, self.continued == nil else { return }
                self.stop()
            }
        }
        #if compiler(>=6.2)
        if #available(iOS 26.0, *) { requestContinuation(turn) }
        #endif
    }

    #if compiler(>=6.2)
    @available(iOS 26.0, *)
    private func requestContinuation(_ turn: UUID) {
        guard let bundle = Bundle.main.bundleIdentifier else { return }
        let identifier = bundle + ".directplan." + turn.uuidString
        let scheduler = BGTaskScheduler.shared
        let registered = scheduler.register(forTaskWithIdentifier: identifier, using: .main) { [weak self] task in
            MainActor.assumeIsolated {
                guard let self, !self.finished, self.pending == identifier,
                      let job = task as? BGContinuedProcessingTask else {
                    task.setTaskCompleted(success: false)
                    return
                }
                self.pending = nil
                self.continued = job
                job.expirationHandler = { @Sendable [weak self] in
                    Task { @MainActor in
                        guard let self, !self.finished else { return }
                        self.stop()
                    }
                }
                self.report(self.completed)
                self.endBrief()
            }
        }
        guard registered else { return }
        let request = BGContinuedProcessingTaskRequest(identifier: identifier, title: "L.U.K.A.S.",
                                                       subtitle: t("Working on your task", "Auftrag in Arbeit"))
        request.strategy = .fail
        pending = identifier
        do { try scheduler.submit(request) }
        catch { pending = nil } // UIKit's short time allowance remains available.
    }
    #endif

    func report(_ count: Int) {
        completed = count
        #if compiler(>=6.2)
        if #available(iOS 26.0, *), let job = continued as? BGContinuedProcessingTask {
            // The number of future tool calls isn't known. Report actual
            // completed calls plus the outstanding answer, never a timer.
            job.progress.totalUnitCount = Int64(count + 1)
            job.progress.completedUnitCount = Int64(count)
            job.updateTitle("L.U.K.A.S.", subtitle: t("Model calls completed: \(count)", "Modellaufrufe abgeschlossen: \(count)"))
        }
        #endif
    }

    func finish(success: Bool) {
        guard !finished else { return }
        finished = true
        if let pending { BGTaskScheduler.shared.cancel(taskRequestWithIdentifier: pending) }
        pending = nil
        continued?.expirationHandler = nil
        #if compiler(>=6.2)
        if #available(iOS 26.0, *), success, let job = continued as? BGContinuedProcessingTask {
            job.progress.completedUnitCount = job.progress.totalUnitCount
        }
        #endif
        continued?.setTaskCompleted(success: success)
        continued = nil
        endBrief()
    }

    private func endBrief() {
        guard brief != .invalid else { return }
        UIApplication.shared.endBackgroundTask(brief)
        brief = .invalid
    }
}
