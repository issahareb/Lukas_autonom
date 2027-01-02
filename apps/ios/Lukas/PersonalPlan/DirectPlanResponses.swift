// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import Foundation
import CoreFoundation

struct DirectPlanReply: Sendable {
    let text: String
    let calls: [DirectPlanCall]
    let inputTokens: Int?
    let outputTokens: Int?
    #if DEBUG && LUKAS_PLAN_COMPARISON
    var cachedTokens: Int? = nil
    var reasoningTokens: Int? = nil
    var effort: String? = nil
    #endif
}

struct DirectPlanCall: Sendable {
    let id: String
    let name: String
    let arguments: String
}

/// One subscription request. Never retry a turn or use a different credential.
@MainActor
enum DirectPlanResponses {
    private typealias Object = [String: Any]

    static func run(access: String, model: String, input: [[String: Any]], tools: [[String: Any]]) async throws -> DirectPlanReply {
        guard !Task.isCancelled else { throw DirectPlanError.interrupted }
        guard !access.isEmpty, access.utf8.allSatisfy({ (33...126).contains($0) }) else { throw DirectPlanError.expired }
        guard identifier(model, length: 100), !input.isEmpty else { throw DirectPlanError.unsupported }
        var names = Set<String>()
        let functions: [Object] = try tools.map { tool in
            guard tool["type"] as? String == "function", let name = tool["name"] as? String,
                  identifier(name, length: 64, function: true), names.insert(name).inserted,
                  let description = tool["description"] as? String,
                  let schema = tool["parameters"] as? Object else { throw DirectPlanError.policy }
            return ["type": "function", "name": name, "description": description,
                    "parameters": schema, "strict": false]
        }
        let previous = try validate(input)
        var body: Object = ["model": model, "input": input, "store": false, "stream": true]
        if !functions.isEmpty {
            let namespace: Object = ["type": "namespace", "name": "lukas", "tools": functions,
                                     "description": "L.U.K.A.S. functions subject to local permissions and approvals."]
            body["tools"] = [namespace]
        }
        guard let endpoint = URL(string: "https://api.openai.com/v1/responses"),
              JSONSerialization.isValidJSONObject(body),
              let data = try? JSONSerialization.data(withJSONObject: body, options: .withoutEscapingSlashes),
              data.count <= 32 * 1024 * 1024 else { throw DirectPlanError.unsupported }
        var request = URLRequest(url: endpoint)
        request.httpMethod = "POST"
        request.httpBody = data
        request.setValue("Bearer " + access, forHTTPHeaderField: "Authorization")
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.setValue("text/event-stream", forHTTPHeaderField: "Accept")
        do {
            return try await perform(request, names: names, previous: previous)
        } catch let error as DirectPlanError { throw error }
        catch { throw DirectPlanError.interrupted }
    }

    private nonisolated static func identifier(_ value: String, length: Int, function: Bool = false) -> Bool {
        !value.isEmpty && value.utf8.count <= length && value.utf8.allSatisfy { byte in
            switch byte {
            case 48...57, 65...90, 97...122, 45, 95: true
            case 46, 58: !function
            default: false
            }
        }
    }

    private static func validate(_ items: [Object]) throws -> Set<String> {
        var previous = Set<String>(), pending = Set<String>()
        var imageBytes = 0
        for item in items {
            let type = item["type"] as? String
            if type == "function_call" {
                let call = try functionCall(item)
                guard previous.insert(call.id).inserted else { throw DirectPlanError.policy }
                pending.insert(call.id)
            } else if type == "function_call_output" {
                guard let id = item["call_id"] as? String, pending.remove(id) != nil,
                      item["output"] is String else { throw DirectPlanError.policy }
            } else {
                guard item["type"] == nil || type == "message",
                      let role = item["role"] as? String, ["developer", "user", "assistant"].contains(role)
                else { throw DirectPlanError.unsupported }
                if item["content"] is String { continue }
                guard let parts = item["content"] as? [Object], !parts.isEmpty else { throw DirectPlanError.unsupported }
                for part in parts {
                    if part["type"] as? String == "input_file" {
                        let prefix = "data:application/pdf;base64,"
                        guard role == "user", part["file_id"] == nil, part["file_url"] == nil,
                              part["filename"] as? String == "document.pdf",
                              let data = part["file_data"] as? String, data.hasPrefix(prefix),
                              data.utf8.count <= 16 * 1024 * 1024 - imageBytes,
                              let pdf = Data(base64Encoded: String(data.dropFirst(prefix.count))),
                              pdf.starts(with: "%PDF-".utf8)
                        else { throw DirectPlanError.unsupported }
                        imageBytes += data.utf8.count
                        continue
                    }
                    if part["type"] as? String == "input_text", part["text"] is String { continue }
                    guard role == "user", part["type"] as? String == "input_image", part["file_id"] == nil,
                          let data = part["image_url"] as? String, data.utf8.count <= 16 * 1024 * 1024 - imageBytes,
                          let comma = data.firstIndex(of: ","),
                          ["data:image/png;base64", "data:image/jpeg;base64", "data:image/webp;base64", "data:image/gif;base64"]
                            .contains(String(data[..<comma])),
                          let image = Data(base64Encoded: String(data[data.index(after: comma)...])), !image.isEmpty
                    else { throw DirectPlanError.unsupported }
                    imageBytes += data.utf8.count
                }
            }
        }
        guard pending.isEmpty else { throw DirectPlanError.policy }
        return previous
    }

    private nonisolated static func functionCall(_ item: Object) throws -> DirectPlanCall {
        guard item["namespace"] as? String == "lukas",
              let id = item["call_id"] as? String, identifier(id, length: 128),
              let name = item["name"] as? String, identifier(name, length: 64, function: true),
              let arguments = item["arguments"] as? String, arguments.utf8.count <= 16 * 1024 * 1024,
              strictObject(Data(arguments.utf8)) != nil else { throw DirectPlanError.policy }
        return DirectPlanCall(id: id, name: name, arguments: arguments)
    }

    /// Keep the byte loop and JSON validation off the UI actor. Never publish
    /// deltas or provisional function arguments, even if an item says "done".
    private nonisolated static func perform(_ request: URLRequest, names: Set<String>, previous: Set<String>) async throws -> DirectPlanReply {
        try Task.checkCancellation()
        let configuration = URLSessionConfiguration.ephemeral
        configuration.httpCookieStorage = nil
        configuration.httpShouldSetCookies = false
        configuration.urlCredentialStorage = nil
        configuration.urlCache = nil
        let session = URLSession(configuration: configuration, delegate: DirectPlanNoRedirect(), delegateQueue: nil)
        defer { session.invalidateAndCancel() }
        let (bytes, response) = try await session.bytes(for: request)
        guard let http = response as? HTTPURLResponse, http.url == request.url else { throw DirectPlanError.policy }
        guard http.statusCode == 200 else {
            var data = Data()
            for try await byte in bytes {
                if data.count >= 65_536 { break }
                data.append(byte)
            }
            let error = strictObject(data)?["error"] as? Object
            throw failure(error?["code"] as? String, http.statusCode)
        }
        guard http.mimeType?.lowercased() == "text/event-stream" else { throw DirectPlanError.interrupted }
        // AsyncBytes.lines does not bound a single line. Frame LF, CR and CRLF
        // explicitly and bound both the full stream and each accumulated event.
        var line = Data(), payload = Data(), event: String?
        var carriageReturn = false, total = 0
        let eventLimit = 16 * 1024 * 1024
        for try await byte in bytes {
            total += 1
            guard total <= 64 * 1024 * 1024, !Task.isCancelled else { throw DirectPlanError.interrupted }
            let skip = carriageReturn && byte == 10
            carriageReturn = byte == 13
            if skip { continue }
            if byte != 10 && byte != 13 {
                guard line.count + payload.count < eventLimit else { throw DirectPlanError.interrupted }
                line.append(byte)
                continue
            }
            if line.isEmpty {
                if !payload.isEmpty {
                    guard let body = strictObject(payload), let type = body["type"] as? String,
                          event == nil || event == type else { throw DirectPlanError.interrupted }
                    let result = body["response"] as? Object
                    let problem = nonNull(result?["error"]) ?? nonNull(body["error"])
                    if problem != nil || ["error", "response.failed", "response.incomplete", "response.cancelled"].contains(type) {
                        throw failure((problem as? Object)?["code"] as? String ?? body["code"] as? String, 200)
                    }
                    if type == "response.completed" {
                        guard let result else { throw DirectPlanError.interrupted }
                        let reply = try completed(result, names: names, previous: previous)
                        try Task.checkCancellation()
                        return reply
                    }
                }
                payload.removeAll(keepingCapacity: true)
                event = nil
            } else if line.starts(with: "data:".utf8) {
                if !payload.isEmpty { payload.append(10) }
                let data = line.dropFirst(5)
                payload.append(contentsOf: data.dropFirst(data.first == 32 ? 1 : 0))
            } else if line.starts(with: "event:".utf8) {
                guard event == nil, let name = String(data: line.dropFirst(6), encoding: .utf8) else {
                    throw DirectPlanError.interrupted
                }
                event = name.trimmingCharacters(in: .whitespaces)
            }
            line.removeAll(keepingCapacity: true)
        }
        throw DirectPlanError.interrupted
    }

    private nonisolated static func nonNull(_ value: Any?) -> Any? { value is NSNull ? nil : value }

    private nonisolated static func completed(_ result: Object, names: Set<String>, previous: Set<String>) throws -> DirectPlanReply {
        guard result["status"] as? String == "completed", nonNull(result["incomplete_details"]) == nil,
              let output = result["output"] as? [Object] else { throw DirectPlanError.interrupted }
        var ids = previous, texts = [String](), calls = [DirectPlanCall]()
        for item in output {
            guard nonNull(item["status"]) == nil || item["status"] as? String == "completed"
            else { throw DirectPlanError.interrupted }
            switch item["type"] as? String {
            case "reasoning": continue
            case "function_call":
                let call = try functionCall(item)
                guard names.contains(call.name), ids.insert(call.id).inserted else { throw DirectPlanError.policy }
                calls.append(call)
            case "message":
                guard item["role"] as? String == "assistant", let parts = item["content"] as? [Object]
                else { throw DirectPlanError.unsupported }
                for part in parts {
                    if part["type"] as? String == "output_text", let text = part["text"] as? String { texts.append(text) }
                    else if part["type"] as? String == "refusal", let text = part["refusal"] as? String { texts.append(text) }
                    else { throw DirectPlanError.unsupported }
                }
            default: throw DirectPlanError.unsupported
            }
        }
        let text = texts.joined(separator: "\n")
        guard !calls.isEmpty || !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
        else { throw DirectPlanError.interrupted }
        let usage = result["usage"] as? Object
        func count(_ key: String) -> Int? {
            guard let value = usage?[key] as? NSNumber, CFGetTypeID(value) != CFBooleanGetTypeID(),
                  let integer = Int(exactly: value), (0...Int(Int32.max)).contains(integer) else { return nil }
            return integer
        }
        let basic = DirectPlanReply(text: text, calls: calls, inputTokens: count("input_tokens"), outputTokens: count("output_tokens"))
        #if DEBUG && LUKAS_PLAN_COMPARISON
        func detail(_ name: String, _ key: String, _ maximum: Int?) -> Int? {
            guard let maximum, let value = (usage?[name] as? Object)?[key] as? NSNumber,
                  CFGetTypeID(value) != CFBooleanGetTypeID(), let amount = Int(exactly:value),
                  (0...maximum).contains(amount) else { return nil }
            return amount
        }
        var measured = basic
        measured.cachedTokens = detail("input_tokens_details","cached_tokens",basic.inputTokens)
        measured.reasoningTokens = detail("output_tokens_details","reasoning_tokens",basic.outputTokens)
        if let effort = (result["reasoning"] as? Object)?["effort"] as? String,
           ["none","minimal","low","medium","high","xhigh","max"].contains(effort) { measured.effort = effort }
        return measured
        #else
        return basic
        #endif
    }

    private nonisolated static func failure(_ code: String?, _ status: Int) -> DirectPlanError {
        switch code {
        case "subscription_sharing_usage_limit_exceeded", "rate_limit_exceeded": return .limit
        case "subscription_sharing_invalid_user", "token_expired", "invalid_token": return .expired
        case "subscription_sharing_user_not_eligible", "subscription_sharing_route_not_supported",
             "chatpass_v2_scope_not_authorized", "chatpass_v2_invalid_authorization_context": return .policy
        case "subscription_sharing_unsupported_capability", "model_not_found": return .unsupported
        case "subscription_sharing_user_unavailable", "subscription_sharing_usage_unavailable": return .unavailable
        default: break
        }
        switch status {
        case 401: return .expired
        case 403, 300..<400: return .policy
        case 429: return .limit
        case 400, 404, 413, 415, 422: return .unsupported
        case 200: return .interrupted
        default: return .unavailable
        }
    }

    /// Foundation collapses duplicate object keys. Inspect the original UTF-8
    /// first, decoding escaped names so "id" and "\u0069d" are the same key.
    private nonisolated static func strictObject(_ data: Data) -> Object? {
        let bytes = Array(data)
        var keys = [Set<String>](), depth = 0, index = 0, tokens = 0
        func skipSpace(_ start: Int) -> Int {
            var i = start
            while i < bytes.count && (bytes[i] == 32 || bytes[i] == 10 || bytes[i] == 13 || bytes[i] == 9) { i += 1 }
            return i
        }
        guard bytes.dropFirst(skipSpace(0)).first == 123 else { return nil }
        while index < bytes.count {
            switch bytes[index] {
            case 0: return nil
            case 123, 91:
                depth += 1
                tokens += 1
                guard depth <= 64 else { return nil }
                if bytes[index] == 123 { keys.append([]) }
            case 125, 93:
                depth -= 1
                guard depth >= 0 else { return nil }
                if bytes[index] == 125, keys.popLast() == nil { return nil }
            case 44:
                tokens += 1
                let next = skipSpace(index + 1)
                guard next < bytes.count, bytes[next] != 93, bytes[next] != 125 else { return nil }
            case 34:
                let start = index
                index += 1
                while index < bytes.count && bytes[index] != 34 {
                    if bytes[index] == 92 { index += 1 }
                    index += 1
                }
                guard index < bytes.count else { return nil }
                let next = skipSpace(index + 1)
                if next < bytes.count && bytes[next] == 58 {
                    guard !keys.isEmpty, let key = try? JSONDecoder().decode(String.self, from: Data(bytes[start...index])),
                          keys[keys.count - 1].insert(key).inserted else { return nil }
                }
            default: break
            }
            guard tokens <= 200_000 else { return nil }
            index += 1
        }
        guard depth == 0, keys.isEmpty else { return nil }
        return try? JSONSerialization.jsonObject(with: data) as? Object
    }
}

private final class DirectPlanNoRedirect: NSObject, URLSessionTaskDelegate {
    nonisolated func urlSession(_ session: URLSession, task: URLSessionTask,
                                willPerformHTTPRedirection response: HTTPURLResponse,
                                newRequest request: URLRequest,
                                completionHandler: @escaping @Sendable (URLRequest?) -> Void) {
        completionHandler(nil)
    }
}
