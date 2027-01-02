// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import CoreFoundation
import Foundation
import LukasKit

@MainActor
struct DirectAccountContext {
    let savedMessageId: Int
    let instructions: String
    let history: [[String: Any]]
    let tools: [[String: Any]]
    let readOnly: Set<String>
}

struct DirectAccountOutput: Sendable {
    let ok: Bool
    let text: String
    let approvalRequired: Bool
}

/// One account turn. This side of the bridge has no access to the provider session.
@MainActor
final class DirectPlanAccount {
    private typealias Object = [String: Any]
    private enum Phase { case fresh, starting, active, finishing, finished, cancelled }
    private struct Reply: Decodable {
        let ok: Bool
        let text: String?
        let approvalRequired: Bool?
    }

    private let cloud: LukasCloud
    private let conversation: Int
    private let turn: String
    private var phase = Phase.fresh
    private var names = Set<String>()
    private var readOnly = Set<String>()
    private var submitted = Set<String>()
    private var pending = [String: DirectPlanCall]()
    private var running = 0

    init(cloud: LukasCloud, conversation: Int, turn: UUID) {
        self.cloud = cloud
        self.conversation = conversation
        self.turn = turn.uuidString.lowercased()
    }

    func start(text: String, attachments: [Int], model: String, language: String,
               useMemory: Bool, useTools: Bool) async throws -> DirectAccountContext {
        guard phase == .fresh else { throw DirectPlanError.conflict }
        guard conversation > 0, attachments.count <= 5, attachments.allSatisfy({ $0 > 0 }),
              Set(attachments).count == attachments.count, !text.isEmpty || !attachments.isEmpty,
              text.utf16.count <= 100_000, safe(text),
              model.range(of: #"^[a-zA-Z0-9._:-]{1,100}\z"#, options: .regularExpression) != nil
        else { throw DirectPlanError.invalid }
        phase = .starting
        let data = try await post(.start, [
            "content": text, "attachmentIds": attachments, "model": model,
            "sprache": language.lowercased().hasPrefix("de") ? "de" : "en",
            "zone": TimeZone.current.identifier, "useMemory": useMemory, "useTools": useTools
        ])
        guard let result = try? JSONSerialization.jsonObject(with: data) as? Object,
              let number = result["savedMessageId"] as? NSNumber, CFGetTypeID(number) != CFBooleanGetTypeID(),
              let id = number as? Int, id > 0,
              let instructions = result["instructions"] as? String, safe(instructions),
              let messages = result["history"] as? [Object], messages.last?["role"] as? String == "user",
              let definitions = result["tools"] as? [Object], useTools || definitions.isEmpty,
              let reads = result["readOnly"] as? [String] else { throw DirectPlanError.policy }

        // The last user item already includes this prompt and its attachments.
        // Only forward message fields, never server metadata or privileged roles.
        let history = try messages.map { try message($0) }
        let tools: [Object] = try definitions.map { item in
            guard item["type"] as? String == "function", let name = item["name"] as? String,
                  name.range(of: #"^[a-zA-Z0-9_-]{1,64}\z"#, options: .regularExpression) != nil,
                  names.insert(name).inserted, let description = item["description"] as? String, safe(description),
                  let schema = item["parameters"] as? Object else { throw DirectPlanError.policy }
            return ["type": "function", "name": name, "description": description, "parameters": schema]
        }
        readOnly = Set(reads)
        guard readOnly.isSubset(of: names) else { throw DirectPlanError.policy }
        phase = .active
        return DirectAccountContext(savedMessageId: id, instructions: instructions, history: history,
                                    tools: tools, readOnly: readOnly)
    }

    func check() async throws {
        guard phase == .active else { throw DirectPlanError.conflict }
        guard try await reply(.check).ok else { throw DirectPlanError.conflict }
    }

    func tool(call: DirectPlanCall, child: Bool, approved: Bool) async throws -> DirectAccountOutput {
        guard phase == .active, names.contains(call.name), !child || (readOnly.contains(call.name) && !approved),
              call.id.range(of: #"^[a-zA-Z0-9._:-]{1,256}\z"#, options: .regularExpression) != nil,
              call.arguments.utf8.count <= 256 * 1024, safe(call.arguments),
              let fields = try? JSONSerialization.jsonObject(with: Data(call.arguments.utf8)) as? Object,
              let normalized = try? JSONSerialization.data(withJSONObject: fields, options: .withoutEscapingSlashes),
              safe(String(decoding: normalized, as: UTF8.self))
        else { throw DirectPlanError.policy }
        // Reserve before suspending. Parallel readers can proceed, but a second
        // dispatch is possible only for the precise call the user reviewed.
        if approved {
            guard let prior = pending[call.id], prior.name == call.name,
                  prior.arguments.utf8.elementsEqual(call.arguments.utf8) else { throw DirectPlanError.policy }
            pending.removeValue(forKey: call.id)
        } else if !submitted.insert(call.id).inserted {
            throw DirectPlanError.conflict
        }
        running += 1
        defer { running -= 1 }
        let result = try await reply(.tool, [
            "callId": call.id, "name": call.name, "arguments": call.arguments,
            "child": child, "approved": approved
        ])
        guard let text = result.text, safe(text) else { throw DirectPlanError.policy }
        let approval = result.approvalRequired ?? false
        if approval {
            guard !approved, !result.ok else { throw DirectPlanError.policy }
            if !child { pending[call.id] = call }
        }
        return DirectAccountOutput(ok: result.ok, text: text, approvalRequired: approval)
    }

    func finish(_ content: String) async throws {
        guard phase == .active, running == 0 else { throw DirectPlanError.conflict }
        guard !content.isEmpty, content.utf16.count <= 200_000, safe(content) else { throw DirectPlanError.policy }
        phase = .finishing
        guard try await reply(.finish, ["content": content]).ok else { throw DirectPlanError.conflict }
        phase = .finished
        pending.removeAll()
    }

    func cancel() async {
        guard phase != .cancelled, phase != .finished else { return }
        let started = phase != .fresh
        phase = .cancelled
        pending.removeAll()
        guard started else { return }
        // The caller may already be cancelled. Attempt cleanup once, independently.
        await Task { @MainActor in _ = try? await self.post(.cancel, [:]) }.value
    }

    private func safe(_ text: String) -> Bool {
        // Check quoted credentials in JSON too. Arguments are checked both as
        // supplied and after decoding escapes, but are never rewritten on dispatch.
        let credential = #"(?i)"(?:password|passwort|api[_-]?key|access[_-]?token|refresh[_-]?token|client[_-]?secret|authorization)"\s*:"#
        return text.isEmpty || (DirectPlanTools.allowedText(text, limit: 2 * 1024 * 1024)
            && text.range(of: credential, options: .regularExpression) == nil)
    }

    private func message(_ item: Object) throws -> Object {
        guard let role = item["role"] as? String, role == "user" || role == "assistant"
        else { throw DirectPlanError.policy }
        if let text = item["content"] as? String, safe(text) { return ["role": role, "content": text] }
        guard let parts = item["content"] as? [Object], !parts.isEmpty else { throw DirectPlanError.policy }
        let content: [Object] = try parts.map { part in
            if part["type"] as? String == "input_text", let text = part["text"] as? String, safe(text) {
                return ["type": "input_text", "text": text]
            }
            if role == "user", part["type"] as? String == "input_file", let data = part["file_data"] as? String,
               data.hasPrefix("data:application/pdf;base64,JVBERi") {
                return ["type": "input_file", "filename": "document.pdf", "file_data": data]
            }
            // DirectPlanResponses also validates MIME, base64 and cumulative size before sending.
            guard role == "user", part["type"] as? String == "input_image",
                  let url = part["image_url"] as? String, url.hasPrefix("data:image/")
            else { throw DirectPlanError.policy }
            return ["type": "input_image", "image_url": url]
        }
        return ["role": role, "content": content]
    }

    private func reply(_ operation: LukasCloud.DirectOperation, _ fields: Object = [:]) async throws -> Reply {
        let data = try await post(operation, fields)
        guard let result = try? JSONDecoder().decode(Reply.self, from: data) else { throw DirectPlanError.interrupted }
        return result
    }

    private func post(_ operation: LukasCloud.DirectOperation, _ fields: Object) async throws -> Data {
        guard !Task.isCancelled else { throw DirectPlanError.interrupted }
        var body = fields
        body["turn"] = turn
        guard let data = try? JSONSerialization.data(withJSONObject: body) else { throw DirectPlanError.invalid }
        do {
            let result = try await cloud.directPlan(operation, conversation: conversation, body: data)
            guard !Task.isCancelled, phase != .cancelled || operation == .cancel else { throw CancellationError() }
            return result
        } catch LukasError.unauthorized { throw DirectPlanError.policy }
        catch LukasError.server(let status, _) {
            switch status {
            case 400, 413: throw DirectPlanError.invalid
            case 401, 403, 429: throw DirectPlanError.policy
            case 404, 409, 410: throw DirectPlanError.conflict
            default: throw DirectPlanError.interrupted
            }
        } catch { throw DirectPlanError.interrupted }
    }
}
