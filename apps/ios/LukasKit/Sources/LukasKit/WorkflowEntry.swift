// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import Foundation

public enum WorkflowEntry {
    /// Never fetch a pasted URL. Resolve only the expected path on the account's server.
    public static func parse(_ raw: String, server: URL) -> UUID? {
        if let direct = UUID(uuidString: raw) { return direct }
        guard let address = URL(string: raw), address.user == nil, address.password == nil,
              address.query == nil, address.fragment == nil, address.scheme == "https",
              let code = UUID(uuidString: address.lastPathComponent),
              address.deletingLastPathComponent().absoluteString == server.appendingPathComponent("skills", isDirectory: true).absoluteString
        else { return nil }
        return code
    }

    @MainActor public static func canStart(_ current: ChatModel) -> Bool {
        !current.isBusy && !current.isLoading && !current.isUploading &&
        current.openApprovals.isEmpty && current.waiting.isEmpty && current.pending.isEmpty &&
        current.draft.isEmpty && current.clarification == nil && current.handover == nil && current.problem == nil
    }

    public enum Option: Equatable, Sendable { case pro, searches, max }
    public static func next(for plan: UsageToday.Plan) -> Option? {
        switch plan.name.lowercased() {
        case "free": return .pro
        case "pro":
            if let web = plan.searches, web.total > 0 && web.left == 0 { return .searches }
            if plan.saving == true || plan.month?.leftPercent == 0 { return .max }
            return nil
        default: return nil
        }
    }
}
