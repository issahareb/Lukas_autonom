// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
#if DEBUG && LUKAS_PLAN_COMPARISON
import CryptoKit
import Foundation

/// Synthetic protocol fixtures. No network, Keychain writes or model requests.
@main
struct PrivatePlanFixtures {
    enum Failure: Error { case expected(PlanError), invalid }
    static func rejects(_ expected: PlanError, _ operation: () throws -> Void) throws {
        do { try operation() }
        catch let problem as PlanError where problem == expected { return }
        throw Failure.expected(expected)
    }

    static func main() throws {
        try checkPlanIdentity()
        try authorization()
        try requests()
        try stream()
        print("Private plan fixtures passed.")
    }

    static func authorization() throws {
        let redirect = URL(string: "http://127.0.0.1:53217/auth/callback")!
        let host = "urn:uuid:" + UUID().uuidString.lowercased()
        let attempt = PlanAttempt(host: host, previous: nil)
        let authorized = try attempt.authorization(for: redirect)
        func parameter(_ name: String, _ url: URL) -> String? {
            URLComponents(url: url, resolvingAgainstBaseURL: false)?.queryItems?.first { $0.name == name }?.value
        }
        let challenge = Data(SHA256.hash(data: Data(attempt.verifier.utf8))).base64EncodedString()
            .replacingOccurrences(of: "+", with: "-").replacingOccurrences(of: "/", with: "_").replacingOccurrences(of: "=", with: "")
        guard authorized.host == "auth.openai.com", parameter("client_id", authorized) == "dynamic_agent_client",
              parameter("agent_name_hint", authorized) == "L.U.K.A.S.", parameter("code_challenge", authorized) == challenge,
              parameter("redirect_uri", authorized) == redirect.absoluteString, parameter("ext_agent_host_id", authorized) == host,
              parameter("nonce", authorized) != parameter("state", authorized),
              parameter("scope", authorized)?.contains("chatgpt.tokens.use.direct") == true else { throw Failure.invalid }
        let base = redirect.absoluteString + "?state=" + attempt.state
        let valid = base + "&code=a%2Bb%26c&client_id=oaiapp_123"
        let result = try attempt.exchange(URL(string: valid)!, redirect: redirect)
        guard result.client == "oaiapp_123", result.fields["code"] == "a+b&c",
              result.fields["code_verifier"] == attempt.verifier, result.fields["redirect_uri"] == redirect.absoluteString,
              let form = PlanAPI.form(result.fields).httpBody,
              String(decoding: form, as: UTF8.self).contains("code=a%2Bb%26c") else { throw Failure.invalid }
        for bad in [valid + "&state=x", valid + "&code=y", valid + "&client_id=x", base + "&code=x",
                    base + "&code=x&client_id=dynamic_agent_client", valid.replacingOccurrences(of: "53217", with: "53218"),
                    valid.replacingOccurrences(of: attempt.state, with: "other")] {
            try rejects(.callback) { _ = try attempt.exchange(URL(string: bad)!, redirect: redirect) }
        }
        try rejects(.denied) { _ = try attempt.exchange(URL(string: base + "&error=access_denied")!, redirect: redirect) }
        let saved = PlanRegistration(id: result.client, subject: "subject", email: nil, needsConsent: true)
        let next = PlanAttempt(host: host, previous: saved)
        let url = try next.authorization(for: redirect)
        guard next.state != attempt.state, next.nonce != attempt.nonce, next.verifier != attempt.verifier,
              parameter("agent_name_hint", url) == nil, parameter("prompt", url) == "consent",
              parameter("client_id", url) == saved.id else { throw Failure.invalid }
        let again = redirect.absoluteString + "?state=" + next.state + "&code=abc"
        let returning = try next.exchange(URL(string: again)!, redirect: redirect)
        guard returning.client == saved.id else { throw Failure.invalid }
        try rejects(.callback) { _ = try next.exchange(URL(string: again + "&client_id=oaiapp_other")!, redirect: redirect) }
        var profile = PlanProfile(host: host)
        try profile.record(saved)
        try rejects(.identity) {
            try profile.record(PlanRegistration(id: saved.id, subject: "different", email: nil, needsConsent: false))
        }
        func allowed(_ scope: String) -> Bool {
            PlanGrant(access_token: "mock", refresh_token: nil, id_token: "mock", token_type: "Bearer",
                      expires_in: 3600, scope: scope).permitsInference
        }
        guard !allowed("openid"), !allowed("resource.invoke chatgpt.tokens.use.direct.extra"),
              allowed("resource.invoke chatgpt.tokens.use.direct") else { throw Failure.invalid }
    }

    static func requests() throws {
        let catalog = Data(#"{"models":[{"slug":"x","display_name":"X","visibility":"hidden"},{"slug":"a","display_name":"A","visibility":"list","supported_reasoning_levels":[{"effort":"medium"}]},{"slug":"a","display_name":"Alias","visibility":"list"}]}"#.utf8)
        let choices = try PlanModel.choices(catalog)
        guard choices.count == 1, choices.first?.id == "a", choices.first?.name == "A", choices.first?.efforts == ["medium"] else { throw Failure.invalid }
        try rejects(.emptyCatalog) { _ = try PlanModel.choices(Data(#"{"models":[]}"#.utf8)) }
        let request = try PlanAPI.request(access: "mock", model: "a", history: [], question: "fixture")
        guard request.url?.absoluteString == "https://api.openai.com/v1/responses", request.httpMethod == "POST",
              request.value(forHTTPHeaderField: "Authorization") == "Bearer mock", let body = request.httpBody,
              let payload = try JSONSerialization.jsonObject(with: body) as? [String: Any],
              Set(payload.keys) == ["model", "input", "store", "stream", "instructions"], payload["model"] as? String == "a",
              payload["store"] as? Bool == false, payload["stream"] as? Bool == true,
              payload["input"] as? [[String: String]] == [["role": "user", "content": "fixture"]]
        else { throw Failure.invalid }
        guard PlanAPI.failure(status: 401, code: nil) == .expired, PlanAPI.failure(status: 429, code: nil) == .limit,
              PlanAPI.failure(status: 403, code: nil) == .policy,
              PlanAPI.failure(status: 503, code: nil) == .unavailable else { throw Failure.invalid }
    }

    static func stream() throws {
        var stream = PlanStream()
        try stream.receive(#"data: {"type":"response.output_text.delta","delta":"Hi"}"#)
        try stream.receive("")
        try rejects(.incomplete) { _ = try stream.result() }
        var stopped = stream
        try stopped.receive(#"data: {"type":"response.failed","response":{"error":{"code":"subscription_sharing_usage_limit_exceeded"}}}"#)
        try rejects(.limit) { try stopped.receive("") }
        try rejects(.incomplete) { _ = try stopped.result() }
        try stream.receive(#"data: {"type":"response.completed","response":{"status":"completed","usage":{"input_tokens":8,"output_tokens":5,"input_tokens_details":{"cached_tokens":2},"output_tokens_details":{"reasoning_tokens":3},"total_tokens":13}}}"#)
        try stream.receive("")
        guard try stream.result() == "Hi", stream.usage.total == 13, stream.usage.cached == 2,
              stream.usage.thinking == 3, stream.usage.model == nil else { throw Failure.invalid }
        try rejects(.incomplete) { try stream.receive("data: [DONE]") }
        var missing = PlanStream()
        try missing.receive(#"data: {"type":"response.completed","response":{"status":"completed","output":[{"type":"message","role":"assistant","content":[{"type":"output_text","text":"ok"}]}]}}"#)
        try missing.receive("")
        guard try missing.result() == "ok", missing.usage.total == nil else { throw Failure.invalid }
    }
}
#endif
