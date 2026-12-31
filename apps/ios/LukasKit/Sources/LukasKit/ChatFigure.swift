// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import Foundation

/// The pictures inside an answer: a chart, a calculator with sliders and a route. A model wrote them, so everything
/// is checked and limited here, and a formula is read, never executed. The dashboard does the same in
/// artifacts/lukas-ui/src/lib/chat-figures.ts, and the server asks for them in api-server/src/lib/answer-figures.ts.
public enum ChatFigure: Equatable, Hashable, Sendable {
    case chart(Chart)
    case calculator(Calculator)
    case route(Route)

    public struct Chart: Equatable, Hashable, Sendable {
        public enum Kind: String, Sendable { case bar, line, share }
        public struct Series: Equatable, Hashable, Sendable {
            public var name: String
            public var values: [Double?]
            public var sources: [URL?] = []
            public func source(at index: Int) -> URL? { sources.indices.contains(index) ? sources[index] : nil }
        }
        public var kind: Kind
        public var title: String
        public var unit: String
        public var labels: [String]
        public var series: [Series]
    }

    public struct Calculator: Equatable, Hashable, Sendable {
        public struct Input: Equatable, Hashable, Identifiable, Sendable {
            public var id: String
            public var name: String
            public var unit: String
            public var min: Double
            public var max: Double
            public var step: Double
            public var value: Double
        }
        public struct Result: Equatable, Hashable, Identifiable, Sendable {
            public var id: String
            public var name: String
            public var unit: String
            public var isMain: Bool
            var formula: Formula
        }
        public var title: String
        public var inputs: [Input]
        public var results: [Result]

        public var main: Result { results.first(where: \.isMain) ?? results[results.count - 1] }
        public var given: [String: Double] { Dictionary(uniqueKeysWithValues: inputs.map { ($0.id, $0.value) }) }

        /// Every result for these settings. One is missing where nothing can be worked out, for example after dividing by zero.
        public func work(_ settings: [String: Double]) -> [String: Double] {
            var values = settings, out = [String: Double]()
            for result in results {
                let value = result.formula.value(values)
                values[result.id] = value
                if value.isFinite { out[result.id] = value }
            }
            return out
        }

        /// The main result along the whole way of one slider, the others staying where they are.
        public func course(_ settings: [String: Double], along id: String, points: Int = 41) -> [(x: Double, y: Double)] {
            guard let input = inputs.first(where: { $0.id == id }) else { return [] }
            let main = main.id
            return (0..<points).compactMap { place in
                var settings = settings
                let x = input.min + (input.max - input.min) * Double(place) / Double(points - 1)
                settings[id] = x
                return work(settings)[main].map { (x, $0) }
            }
        }
    }

    /// A way to a place. The maps app knows where the person is and shows the time and the distance itself.
    public struct Route: Equatable, Hashable, Sendable {
        public enum Way: String, Sendable { case car, transit, walk, bike }
        public var to: String
        /// Empty: from where the person is.
        public var from: String
        public var by: Way

        /// The names of the ways at Apple and at Google. Apple has none for a bicycle, there the person chooses it in the app.
        private var names: (apple: String, google: String) {
            switch by {
            case .car: ("d", "driving")
            case .transit: ("r", "transit")
            case .walk: ("w", "walking")
            case .bike: ("", "bicycling")
            }
        }
        public var apple: URL? { link("https://maps.apple.com/", [("daddr", to), ("saddr", from), ("dirflg", names.apple)]) }
        public var google: URL? { link("https://www.google.com/maps/dir/", [("api", "1"), ("destination", to), ("origin", from), ("travelmode", names.google)]) }
        private func link(_ address: String, _ fields: [(String, String)]) -> URL? {
            // URLComponents leaves "+" as it is, and a server reads it as a space.
            let safe = CharacterSet(charactersIn: "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-._~")
            return URL(string: address + "?" + fields.filter { !$0.1.isEmpty }.map { $0.0 + "=" + ($0.1.addingPercentEncoding(withAllowedCharacters: safe) ?? "") }.joined(separator: "&"))
        }
    }

    public static let languages = ["chart", "calculator", "route"]

    /// nil: this is not such a picture, or not yet a complete one.
    public init?(language: String, _ source: String) {
        guard source.utf8.count <= 20_000, let data = try? JSONSerialization.jsonObject(with: Data(source.utf8)) as? [String: Any] else { return nil }
        switch language {
        case "chart": guard let chart = Chart(data) else { return nil }; self = .chart(chart)
        case "calculator": guard let one = Calculator(data) else { return nil }; self = .calculator(one)
        case "route":
            let to = Self.text(data["to"], 200)
            guard !to.isEmpty else { return nil }
            self = .route(Route(to: to, from: Self.text(data["from"], 200), by: Route.Way(rawValue: data["by"] as? String ?? "") ?? .car))
        default: return nil
        }
    }

    fileprivate static func text(_ value: Any?, _ most: Int = 80) -> String {
        guard let text = value as? String else { return "" }
        return String(text.replacingOccurrences(of: #"[\p{C}\s]+"#, with: " ", options: .regularExpression).trimmingCharacters(in: .whitespaces).prefix(most))
    }
    /// true and false are numbers to the reader of JSON, here they are none.
    fileprivate static func number(_ value: Any?) -> Double? {
        guard let number = value as? NSNumber, !(value is Bool && (String(describing: type(of: number)).contains("Boolean"))) else { return nil }
        let double = number.doubleValue
        return double.isFinite && abs(double) < 1e15 ? double : nil
    }

    /// 12.345 € and 3,50 €: as many places as the size of the number deserves.
    public static func amount(_ value: Double?, _ unit: String, _ locale: Locale) -> String {
        guard let value else { return "–" }
        // Money has two places or none, never one.
        let isMoney = unit.range(of: #"^[€$£¥]|^[A-Z]{3}$"#, options: .regularExpression) != nil
        let isWhole = value.rounded() == value || abs(value) >= 1000
        let shown = value.formatted(.number.precision(.fractionLength(isWhole ? 0...0 : isMoney ? 2...2 : 0...2)).rounded(rule: .toNearestOrAwayFromZero).locale(locale))
        return unit.isEmpty ? shown : shown + "\u{A0}" + unit
    }
}

private extension ChatFigure.Chart {
    init?(_ data: [String: Any]) {
        let kind = Kind(rawValue: data["type"] as? String ?? "") ?? .bar
        let labels = (data["labels"] as? [Any] ?? []).map { ChatFigure.text(($0 as? NSNumber)?.stringValue ?? $0, 40) }
        let series = (data["series"] as? [Any] ?? []).map { one in
            let one = one as? [String: Any] ?? [:]
            let sources: [URL?] = (one["sources"] as? [Any] ?? []).prefix(40).map { raw in
                guard let text = raw as? String, text.utf8.count <= 1200, let url = URL(string:text),
                      url.scheme?.lowercased() == "https", let host = url.host, !host.isEmpty,
                      url.user == nil, url.password == nil else { return nil }
                return url
            }
            return Series(name: ChatFigure.text(one["name"]), values: (one["values"] as? [Any] ?? []).map(ChatFigure.number), sources: sources)
        }
        guard (2...40).contains(labels.count), (1...4).contains(series.count),
              series.allSatisfy({ $0.values.count == labels.count && $0.values.contains { $0 != nil } }) else { return nil }
        // Parts of a whole: exactly one row, nothing below zero, and a whole.
        if kind == .share {
            guard series.count == 1, series[0].values.allSatisfy({ ($0 ?? -1) >= 0 }), series[0].values.contains(where: { ($0 ?? 0) > 0 }) else { return nil }
        }
        self.init(kind: kind, title: ChatFigure.text(data["title"], 120), unit: ChatFigure.text(data["unit"], 12), labels: labels, series: series)
    }
}

private extension ChatFigure.Calculator {
    init?(_ data: [String: Any]) {
        let wanted = (inputs: data["inputs"] as? [[String: Any]] ?? [], results: data["results"] as? [[String: Any]] ?? [])
        guard (1...6).contains(wanted.inputs.count), (1...4).contains(wanted.results.count) else { return nil }
        var inputs = [Input](), results = [Result](), known = Set<String>()
        for one in wanted.inputs {
            let id = ChatFigure.text(one["id"]), step = ChatFigure.number(one["step"]) ?? 1
            guard id.range(of: #"^[A-Za-z_][A-Za-z0-9_]{0,39}$"#, options: .regularExpression) != nil, Formula.functions[id] == nil, known.insert(id).inserted,
                  let min = ChatFigure.number(one["min"]), let max = ChatFigure.number(one["max"]), min < max, step > 0, step <= max - min else { return nil }
            let name = ChatFigure.text(one["name"])
            inputs.append(Input(id: id, name: name.isEmpty ? id : name, unit: ChatFigure.text(one["unit"], 12), min: min, max: max, step: step,
                                value: Swift.min(max, Swift.max(min, ChatFigure.number(one["value"]) ?? min))))
        }
        // Exactly one result matters most. Without a mark it is the last one, that is where a calculation ends.
        let main = wanted.results.firstIndex { $0["main"] as? Bool == true } ?? wanted.results.count - 1
        for (place, one) in wanted.results.enumerated() {
            let given = ChatFigure.text(one["id"]), id = given.isEmpty ? "result\(place + 1)" : given, name = ChatFigure.text(one["name"])
            guard let formula = Formula(one["formula"] as? String ?? "", known: known), known.insert(id).inserted else { return nil }
            results.append(Result(id: id, name: name.isEmpty ? id : name, unit: ChatFigure.text(one["unit"], 12), isMain: place == main, formula: formula))
        }
        self.init(title: ChatFigure.text(data["title"], 120), inputs: inputs, results: results)
    }
}

/// Numbers, names, + - * / ^ and brackets. Anything else is no formula.
struct Formula: Equatable, Hashable, Sendable {
    private indirect enum Part: Equatable, Hashable, Sendable {
        case number(Double), name(String), minus(Part), pair(Character, Part, Part), call(String, [Part])
    }
    private let whole: Part
    static let functions: [String: @Sendable ([Double]) -> Double] = [
        "min": { $0.min()! }, "max": { $0.max()! }, "floor": { $0[0].rounded(.down) }, "ceil": { $0[0].rounded(.up) }, "abs": { abs($0[0]) }, "sqrt": { $0[0].squareRoot() },
        "round": { all in
            let by = pow(10, all.count > 1 ? min(6, max(0, all[1].rounded(.towardZero))) : 0)
            return (all[0] * by + 0.5).rounded(.down) / by
        },
    ]

    init?(_ source: String, known: Set<String>) {
        guard source.utf8.count <= 400 else { return nil }
        var reader = Reader(signs: source.matches(of: #/[0-9]+(?:\.[0-9]+)?|[A-Za-z_][A-Za-z0-9_]*|[^\s]/#).map { String($0.output) }, known: known)
        guard let whole = try? reader.sum(), reader.place == reader.signs.count else { return nil }
        self.whole = whole
    }

    func value(_ values: [String: Double]) -> Double { Self.value(whole, values) }
    private static func value(_ part: Part, _ values: [String: Double]) -> Double {
        switch part {
        case .number(let number): return number
        case .name(let name): return values[name] ?? .nan
        case .minus(let one): return -value(one, values)
        case .call(let name, let all): return functions[name]!(all.map { value($0, values) })
        case .pair(let sign, let one, let other):
            let a = value(one, values), b = value(other, values)
            switch sign {
            case "+": return a + b
            case "-": return a - b
            case "*": return a * b
            case "/": return a / b
            default: return pow(a, b)
            }
        }
    }

    private struct Wrong: Error {}
    private struct Reader {
        let signs: [String]
        let known: Set<String>
        var place = 0, depth = 0

        init(signs: [String], known: Set<String>) { (self.signs, self.known) = (signs, known) }

        mutating func next(_ wanted: String...) -> Character? {
            guard place < signs.count, wanted.contains(signs[place]) else { return nil }
            place += 1
            return signs[place - 1].first
        }
        mutating func sum() throws -> Part {
            var left = try product()
            while let sign = next("+", "-") { left = .pair(sign, left, try product()) }
            return left
        }
        mutating func product() throws -> Part {
            var left = try signed()
            while let sign = next("*", "/") { left = .pair(sign, left, try signed()) }
            return left
        }
        mutating func signed() throws -> Part {
            depth += 1
            defer { depth -= 1 }
            guard depth <= 60 else { throw Wrong() }
            if next("-") != nil { return .minus(try signed()) }
            let base = try atom()
            return next("^") == nil ? base : .pair("^", base, try signed())
        }
        mutating func atom() throws -> Part {
            guard place < signs.count else { throw Wrong() }
            let sign = signs[place]
            place += 1
            if sign.first!.isASCII, sign.first!.isNumber, let number = Double(sign) { return .number(number) }
            if sign == "(" {
                let inside = try sum()
                guard next(")") != nil else { throw Wrong() }
                return inside
            }
            if Formula.functions[sign] != nil {
                guard next("(") != nil else { throw Wrong() }
                var all = [try sum()]
                while next(",") != nil { all.append(try sum()) }
                guard next(")") != nil, all.count <= 8 else { throw Wrong() }
                return .call(sign, all)
            }
            guard known.contains(sign) else { throw Wrong() }
            return .name(sign)
        }
    }
}
