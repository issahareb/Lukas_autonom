// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import Foundation

/// How long a model may think before it answers. The names are those of the server.
public enum ThinkingDepth: String, Codable, CaseIterable, Sendable {
    case low, medium, high, xhigh, max
}

/// Model and thinking depth for the next messages. nil is "Auto": Lukas decides by task.
public struct ModelChoice: Codable, Equatable, Sendable {
    /// For example "openai:gpt-6.1-terra".
    public var model: String?
    public var depth: ThinkingDepth?
    public init(model: String? = nil, depth: ThinkingDepth? = nil) { self.model = model; self.depth = depth }
    public var isAuto: Bool { model == nil && depth == nil }

    /// "local:vendor/model-name" -> "model-name", until the server has told the real name.
    public static func shortName(_ spec: String) -> String {
        String(spec[(spec.firstIndex(of: ":").map(spec.index(after:)) ?? spec.startIndex)...].split(separator: "/").last ?? "")
    }
}

/// The models of one connected provider that can work with tools.
public struct ModelProvider: Equatable, Identifiable, Sendable {
    public struct Model: Equatable, Hashable, Identifiable, Sendable {
        /// What the server expects: provider and model.
        public var id: String
        public var name: String
        /// Empty: this model has no adjustable depth.
        public var depths: [ThinkingDepth]
        public init(id: String, name: String, depths: [ThinkingDepth]) { self.id = id; self.name = name; self.depths = depths }
    }
    public var id: String
    public var name: String
    public var models: [Model]
    /// Why the list could not be read.
    public var problem: String?
    public init(id: String, name: String, models: [Model], problem: String? = nil) { self.id = id; self.name = name; self.models = models; self.problem = problem }
}

public extension [ModelProvider] {
    func model(_ spec: String?) -> ModelProvider.Model? { spec.flatMap { spec in lazy.flatMap(\.models).first { $0.id == spec } } }

    /// With an automatic model every depth can be chosen, the server takes the nearest one the model has.
    func depths(for spec: String?) -> [ThinkingDepth] { spec == nil ? ThinkingDepth.allCases : model(spec)?.depths ?? ThinkingDepth.allCases }

    /// Another model keeps the depth only when it has it too.
    func choosing(_ spec: String?, in choice: ModelChoice) -> ModelChoice {
        ModelChoice(model: spec, depth: choice.depth.flatMap { depths(for: spec).contains($0) ? $0 : nil })
    }

    /// Every word has to appear somewhere in the names.
    func matching(_ search: String) -> [ModelProvider] {
        let words = search.lowercased().split(whereSeparator: \.isWhitespace)
        guard !words.isEmpty else { return self }
        return compactMap { provider in
            var found = provider
            found.models = provider.models.filter { model in
                let text = "\(model.id) \(model.name) \(provider.name)".lowercased()
                return words.allSatisfy { text.contains($0) }
            }
            return found.models.isEmpty ? nil : found
        }
    }
}
