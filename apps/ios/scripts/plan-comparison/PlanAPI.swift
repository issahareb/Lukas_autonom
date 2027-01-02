// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
#if DEBUG && LUKAS_PLAN_COMPARISON
import Foundation

struct PlanModel: Identifiable, Sendable {
    let id: String
    let name: String
    let efforts: [String]

    static func choices(_ body: Data) throws -> [Self] {
        struct Catalog: Decodable {
            struct Entry: Decodable { let slug, display_name, visibility: String? }
            struct Levels: Decodable {
                struct Level: Decodable { let effort: String? }
                let slug: String?
                let supported_reasoning_levels: [Level]?
            }
            let models: [Entry]
        }
        let entries = try JSONDecoder().decode(Catalog.self, from: body).models
        // Effort controls are optional. An unknown extension must not break the catalog.
        struct Extended: Decodable { let models: [Catalog.Levels] }
        let details = try? JSONDecoder().decode(Extended.self, from: body)
        var seen = Set<String>()
        let choices = entries.compactMap { item -> Self? in
            guard item.visibility == "list", let id = item.slug, !id.isEmpty,
                  let name = item.display_name, !name.isEmpty, seen.insert(id).inserted else { return nil }
            let levels = details?.models.first(where: { $0.slug == id })?.supported_reasoning_levels ?? []
            let efforts = Set(levels.compactMap(\.effort))
            return Self(id: id, name: name, efforts: ["none", "minimal", "low", "medium", "high", "xhigh", "max"].filter(efforts.contains))
        }
        guard !choices.isEmpty else { throw PlanError.emptyCatalog }
        return choices
    }
}

struct PlanTurn: Sendable, Identifiable {
    let id = UUID()
    let question: String
    let answer: String
    let model: String
}

struct PlanUsage: Sendable, Encodable {
    let model, effort: String?
    let input, output, cached, thinking, total: Int?

    init(_ response: [String: Any]?) {
        model = response?["model"] as? String
        effort = (response?["reasoning"] as? [String: Any])?["effort"] as? String
        let usage = response?["usage"] as? [String: Any]
        input = usage?["input_tokens"] as? Int
        output = usage?["output_tokens"] as? Int
        total = usage?["total_tokens"] as? Int
        cached = (usage?["input_tokens_details"] as? [String: Any])?["cached_tokens"] as? Int
        thinking = (usage?["output_tokens_details"] as? [String: Any])?["reasoning_tokens"] as? Int
    }
}

struct PlanStream {
    private var data = ""
    private(set) var draft = ""
    private(set) var usage = PlanUsage(nil)
    private(set) var completed = false

    mutating func receive(_ line: String) throws {
        guard !completed else { throw PlanError.incomplete }
        if line.hasPrefix("data:") {
            let value = line.dropFirst(5)
            if !data.isEmpty { data += "\n" }
            data += value.first == " " ? String(value.dropFirst()) : String(value)
            return
        }
        guard line.isEmpty, !data.isEmpty else { return }
        defer { data = "" }
        guard let object = try? JSONSerialization.jsonObject(with: Data(data.utf8)) as? [String: Any],
              let type = object["type"] as? String else { throw PlanError.incomplete }
        let response = object["response"] as? [String: Any]
        switch type {
        case "response.output_text.delta", "response.refusal.delta":
            guard let part = object["delta"] as? String else { throw PlanError.incomplete }
            draft += part
        case "response.completed":
            guard response?["status"] as? String == "completed" else { throw PlanError.incomplete }
            let outputs = response?["output"] as? [[String: Any]] ?? []
            let final = outputs.filter { $0["type"] as? String == "message" && $0["role"] as? String == "assistant" }
                .flatMap { $0["content"] as? [[String: Any]] ?? [] }
                .compactMap { part -> String? in
                    switch part["type"] as? String {
                    case "output_text": return part["text"] as? String
                    case "refusal": return part["refusal"] as? String
                    default: return nil
                    }
                }.joined(separator: "\n")
            if !final.isEmpty { draft = final }
            guard !draft.isEmpty else { throw PlanError.incomplete }
            usage = PlanUsage(response)
            completed = true
        case "response.failed", "response.incomplete", "error":
            let failure = (response?["error"] ?? object["error"]) as? [String: Any]
            throw PlanAPI.failure(status: nil, code: (failure?["code"] ?? object["code"]) as? String)
        default: break
        }
    }

    func result() throws -> String {
        guard completed else { throw PlanError.incomplete }
        return draft
    }
}

/// Keep this transport independent of HTTPLukas, cookies, proxies configured
/// by a Lukas operator, API keys, analytics, URL caches and automatic retries.
enum PlanAPI {
    static func failure(status: Int?, code: String?) -> PlanError {
        switch code {
        case "subscription_sharing_usage_limit_exceeded": return .limit
        case "subscription_sharing_usage_unavailable", "subscription_sharing_user_unavailable": return .unavailable
        case "subscription_sharing_user_not_eligible", "subscription_sharing_unsupported_capability",
             "subscription_sharing_route_not_supported", "chatpass_v2_scope_not_authorized",
             "chatpass_v2_invalid_authorization_context": return .policy
        case "subscription_sharing_invalid_user", "invalid_grant", "invalid_token": return .expired
        default:
            switch status {
            case 401: return .expired
            case 403: return .policy
            case 429: return .limit
            case nil: return .incomplete
            default: return .unavailable
            }
        }
    }

    static func form(_ fields: [String: String], revoke: Bool = false) -> URLRequest {
        let endpoint = revoke ? "https://auth.openai.com/api/accounts/oauth/revoke"
                              : "https://auth.openai.com/api/accounts/oauth/token"
        var request = URLRequest(url: URL(string: endpoint)!, timeoutInterval: revoke ? 6 : 25)
        request.httpMethod = "POST"
        request.setValue("application/x-www-form-urlencoded", forHTTPHeaderField: "Content-Type")
        let safe = CharacterSet(charactersIn: "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-._~")
        let encoded = fields.sorted { $0.key < $1.key }.map { key, value in
            key + "=" + (value.addingPercentEncoding(withAllowedCharacters: safe) ?? "")
        }
        request.httpBody = Data(encoded.joined(separator: "&").utf8)
        return request
    }

    static func request(access: String, model: String, effort: String? = nil, history: [PlanTurn], question: String) throws -> URLRequest {
        var input = history.flatMap { [
            ["role": "user", "content": $0.question],
            ["role": "assistant", "content": $0.answer]
        ] }
        input.append(["role": "user", "content": question])
        var request = URLRequest(url: URL(string: "https://api.openai.com/v1/responses")!, timeoutInterval: 120)
        request.httpMethod = "POST"
        request.setValue("Bearer " + access, forHTTPHeaderField: "Authorization")
        request.setValue("text/event-stream", forHTTPHeaderField: "Accept")
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        var payload: [String: Any] = [
            "model": model, "input": input, "store": false, "stream": true,
            "instructions": "You are L.U.K.A.S. Answer in the user’s language. You can reason and draft text only. You have no tools, live browsing, computer or business data. Never claim to have performed external actions."
        ]
        if let effort { payload["reasoning"] = ["effort": effort] }
        request.httpBody = try JSONSerialization.data(withJSONObject: payload)
        return request
    }

}
#endif
