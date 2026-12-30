// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import Foundation

/// JSON that keeps the order of its fields. An approval must show them the way
/// the server wrote them, and none may get lost.
public indirect enum JSONValue: Equatable, Sendable {
    case null
    case bool(Bool)
    case number(String)
    case string(String)
    case array([JSONValue])
    case object([(name: String, value: JSONValue)])

    public static func == (a: JSONValue, b: JSONValue) -> Bool {
        switch (a, b) {
        case (.null, .null): true
        case (.bool(let x), .bool(let y)): x == y
        case (.number(let x), .number(let y)): x == y
        case (.string(let x), .string(let y)): x == y
        case (.array(let x), .array(let y)): x == y
        case (.object(let x), .object(let y)): x.count == y.count && zip(x, y).allSatisfy { $0.name == $1.name && $0.value == $1.value }
        default: false
        }
    }

    public init?(parsing text: String) {
        var reader = Reader(bytes: Array(text.utf8))
        guard let value = reader.value(depth: 0) else { return nil }
        reader.space()
        guard reader.position == reader.bytes.count else { return nil }
        self = value
    }

    public subscript(_ name: String) -> JSONValue? {
        guard case .object(let fields) = self else { return nil }
        return fields.first { $0.name == name }?.value
    }

    public var string: String? { if case .string(let text) = self { text } else { nil } }

    /// Readable, indented by two spaces like in the dashboard.
    public func pretty(_ indent: String = "") -> String {
        let deeper = indent + "  "
        switch self {
        case .null: return "null"
        case .bool(let value): return value ? "true" : "false"
        case .number(let text): return text
        case .string(let text): return Self.quoted(text)
        case .array(let items):
            return items.isEmpty ? "[]" : "[\n" + items.map { deeper + $0.pretty(deeper) }.joined(separator: ",\n") + "\n" + indent + "]"
        case .object(let fields):
            return fields.isEmpty ? "{}" : "{\n" + fields.map { deeper + Self.quoted($0.name) + ": " + $0.value.pretty(deeper) }.joined(separator: ",\n") + "\n" + indent + "}"
        }
    }

    private static func quoted(_ text: String) -> String {
        var out = "\""
        for scalar in text.unicodeScalars {
            switch scalar {
            case "\"": out += "\\\""
            case "\\": out += "\\\\"
            case "\n": out += "\\n"
            case "\r": out += "\\r"
            case "\t": out += "\\t"
            default:
                if scalar.value < 0x20 { out += "\\u" + String(repeating: "0", count: 4 - String(scalar.value, radix: 16).count) + String(scalar.value, radix: 16) }
                else { out.unicodeScalars.append(scalar) }
            }
        }
        return out + "\""
    }

    private struct Reader {
        let bytes: [UInt8]
        var position = 0

        mutating func space() { while position < bytes.count, [0x20, 0x09, 0x0A, 0x0D].contains(bytes[position]) { position += 1 } }
        mutating func take(_ byte: UInt8) -> Bool {
            space()
            guard position < bytes.count, bytes[position] == byte else { return false }
            position += 1
            return true
        }
        mutating func word(_ text: String) -> Bool {
            let wanted = Array(text.utf8)
            guard position + wanted.count <= bytes.count, Array(bytes[position..<position + wanted.count]) == wanted else { return false }
            position += wanted.count
            return true
        }

        mutating func value(depth: Int) -> JSONValue? {
            space()
            guard depth < 64, position < bytes.count else { return nil }
            switch bytes[position] {
            case UInt8(ascii: "{"):
                position += 1
                var fields: [(name: String, value: JSONValue)] = []
                if take(UInt8(ascii: "}")) { return .object(fields) }
                repeat {
                    space()
                    guard let name = text(), take(UInt8(ascii: ":")), let value = value(depth: depth + 1) else { return nil }
                    fields.append((name, value))
                } while take(UInt8(ascii: ","))
                return take(UInt8(ascii: "}")) ? .object(fields) : nil
            case UInt8(ascii: "["):
                position += 1
                var items: [JSONValue] = []
                if take(UInt8(ascii: "]")) { return .array(items) }
                repeat {
                    guard let value = value(depth: depth + 1) else { return nil }
                    items.append(value)
                } while take(UInt8(ascii: ","))
                return take(UInt8(ascii: "]")) ? .array(items) : nil
            case UInt8(ascii: "\""): return text().map(JSONValue.string)
            case UInt8(ascii: "t"): return word("true") ? .bool(true) : nil
            case UInt8(ascii: "f"): return word("false") ? .bool(false) : nil
            case UInt8(ascii: "n"): return word("null") ? .null : nil
            default:
                let start = position
                while position < bytes.count, "+-.0123456789eE".utf8.contains(bytes[position]) { position += 1 }
                let digits = String(decoding: bytes[start..<position], as: UTF8.self)
                return digits.range(of: #"^-?(0|[1-9]\d*)(\.\d+)?([eE][+-]?\d+)?$"#, options: .regularExpression) != nil ? .number(digits) : nil
            }
        }

        /// The standard decoder knows all escapes. Here it only needs the right piece.
        mutating func text() -> String? {
            guard position < bytes.count, bytes[position] == UInt8(ascii: "\"") else { return nil }
            let start = position
            position += 1
            while position < bytes.count, bytes[position] != UInt8(ascii: "\"") { position += bytes[position] == UInt8(ascii: "\\") ? 2 : 1 }
            guard position < bytes.count else { return nil }
            position += 1
            let piece = Data("[".utf8) + Data(bytes[start..<position]) + Data("]".utf8)
            return (try? JSONDecoder().decode([String].self, from: piece))?.first
        }
    }
}
