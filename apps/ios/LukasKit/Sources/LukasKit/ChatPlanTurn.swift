// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only

/// One reply funded by the selected subscription. The caller captures the provider and permissions
/// when the person sends, before a new conversation has acquired its ID.
@MainActor public final class ChatPlanTurn {
    let run: @MainActor (Int, @escaping @MainActor (ChatEvent) -> Void) async throws -> Void
    let stop: @MainActor () -> Void
    var cloud: CloudPlanTask?

    public init(run: @escaping @MainActor (Int, @escaping @MainActor (ChatEvent) -> Void) async throws -> Void,
                stop: @escaping @MainActor () -> Void) {
        self.run = run
        self.stop = stop
    }

    public static func saved(_ id: Int) -> ChatEvent { .saved(messageId: id) }
    public static func step(_ name: String, _ text: String, ok: Bool) -> ChatEvent {
        .step(WorkStep(tool: name, result: text, ok: ok))
    }
    public static func progress(_ text: String) -> ChatEvent { .progress(text) }
    public static func answer(_ text: String) -> ChatEvent { .answer(text) }
    public static func failed(_ text: String) -> ChatEvent { .failure(text) }
    public static var done: ChatEvent { .done }
}
