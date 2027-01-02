// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import Foundation

/// Deliberately small device capabilities. Model input never selects a URL,
/// provider, credential, app action or recipient. Only the person saves a note.
enum DirectPlanTools {
    typealias Object = [String: Any]
    enum Result {
        case local(String)
        case delegate(String)
    }

    static func allowedText(_ value: String, limit: Int) -> Bool {
        guard !value.isEmpty, value.utf8.count <= limit, !value.contains("\0") else { return false }
        let secret = #"(?i)(?:\bbearer\s+\S{8,}|\bsk-[a-zA-Z0-9_-]{16,}|\beyJ[\w-]{12,}\.[\w-]+\.[\w-]+|-----BEGIN [^-\n]*PRIVATE KEY-----|(?:password|passwort|api[_-]?key|access_token|refresh_token|client_secret)\s*[=:]\s*\S+)"#
        return value.range(of: secret, options: .regularExpression) == nil
    }

    static func definitions(memory: Bool, agents: Bool) -> [Object] {
        let string = ["type": "string"]
        func function(_ name: String, _ description: String, _ fields: [String: Object]) -> Object {
            let parameters: Object = ["type": "object", "properties": fields,
                                      "required": fields.keys.sorted(), "additionalProperties": false]
            return ["type": "function", "name": name, "description": description, "parameters": parameters]
        }
        var result = [
            function("local_time", "Read the current date and time with the iPhone's time zone.", [:]),
            function("calculate", "Arithmetic on two decimal numbers. Use a period as decimal separator.", [
                "left": string, "right": string,
                "operation": ["type": "string", "enum": ["add", "subtract", "multiply", "divide"]]
            ])
        ]
        if memory {
            result.append(function("search_memory", "Find up to five saved notes containing a phrase. Empty query returns recent notes.", ["query": string]))
        }
        if agents {
            result.append(function("ask_subagent", "Give one independent helper a self-contained task. It can use approved read-only tools. Request parallel helpers with separate calls in this round.", ["task": string]))
        }
        return result
    }

    static func evaluate(_ call: DirectPlanCall, memory: [DirectPlanMemory]?, agents: Bool) throws -> Result {
        guard call.arguments.utf8.count <= 12_000,
              let fields = try? JSONSerialization.jsonObject(with: Data(call.arguments.utf8)) as? [String: String]
        else { throw DirectPlanError.policy }
        switch call.name {
        case "local_time" where fields.isEmpty:
            let format = ISO8601DateFormatter()
            format.timeZone = .current
            return .local(format.string(from: Date()) + " " + TimeZone.current.identifier)
        case "calculate":
            guard fields.count == 3, let operation = fields["operation"],
                  let lhs = number(fields["left"]), let rhs = number(fields["right"])
            else { return .local("Expected two finite decimal numbers and one operation.") }
            let value: Decimal
            switch operation {
            case "add": value = lhs + rhs
            case "subtract": value = lhs - rhs
            case "multiply": value = lhs * rhs
            case "divide" where rhs != 0: value = lhs / rhs
            default: return .local("Invalid operation or division by zero.")
            }
            return .local(value.isNaN ? "Result unavailable." : NSDecimalNumber(decimal: value).stringValue)
        case "search_memory":
            guard let memory, fields.count == 1, let query = fields["query"], query.utf8.count <= 256
            else { throw DirectPlanError.policy }
            let matches = memory.reversed().lazy.filter {
                query.isEmpty || $0.text.localizedCaseInsensitiveContains(query)
            }.prefix(5).map(\.text)
            return .local(String(decoding: try JSONEncoder().encode(Array(matches)), as: UTF8.self))
        case "ask_subagent":
            guard agents, fields.count == 1, let task = fields["task"], allowedText(task, limit: 8_000)
            else { throw DirectPlanError.policy }
            return .delegate(task)
        default: throw DirectPlanError.policy
        }
    }

    private static func number(_ string: String?) -> Decimal? {
        guard let string, string.utf8.count <= 32,
              string.range(of: #"\A[+-]?[0-9]+(?:\.[0-9]+)?\z"#, options: .regularExpression) != nil
        else { return nil }
        return Decimal(string: string, locale: Locale(identifier: "en_US_POSIX"))
    }
}
