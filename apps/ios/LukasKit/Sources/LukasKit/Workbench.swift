// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import Foundation
import Observation

/// Only a standalone request to open an editor. Leave remote targets, questions,
/// negations and multi-step instructions to the conversation.
public enum EditorIntent {
    public static func opens(_ draft: String) -> Bool {
        let text = draft.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        if ["/ide", "/editor", "/notepad"].contains(text) { return true }
        return text.wholeMatch(of: /(?:lukas[, ]+)?(?:teste (?:mal )?die computer[ -]use[ -]funktion und )?(?:bitte )?(?:öffne|oeffne|starte|open|launch) (?:bitte )?(?:(?:den|das|die|the) )?(?:notepad|editor|texteditor|ide)(?: bitte)?[.!]?/) != nil
    }
}

/// Session-local drafts. No implicit sync or cross-account recent files.
@MainActor @Observable public final class Workbench {
    public struct File: Identifiable {
        public let id = UUID()
        public let name: String
        public fileprivate(set) var text: String
        public var language: String? {
            switch (name as NSString).pathExtension.lowercased() {
            case "py": "python"
            case "js": "javascript"
            default: nil
            }
        }
        public var html: Bool { ["html","htm"].contains((name as NSString).pathExtension.lowercased()) }
    }
    public static let maxBytes = 65_536
    public private(set) var files = [File(name: "Notepad.txt", text: "")]
    public private(set) var index = 0
    public var current: File { files[index] }
    public var text: String {
        get { current.text }
        set { files[index].text = newValue }
    }
    public init() {}
    public func select(_ id: UUID) {
        if let position = files.firstIndex(where: { $0.id == id }) { index = position }
    }
    @discardableResult public func add(_ name: String, text: String = "") -> Bool {
        let clean = name.trimmingCharacters(in: .whitespacesAndNewlines)
        guard files.count < 24, text.utf8.count <= Self.maxBytes, !clean.isEmpty,
              clean.utf8.count <= 100, !clean.hasPrefix("."), !clean.contains("/"), !clean.contains("\\"),
              clean.rangeOfCharacter(from: .controlCharacters) == nil,
              !files.contains(where: { $0.name.lowercased() == clean.lowercased() }) else { return false }
        files.append(File(name: clean, text: text))
        index = files.count - 1
        return true
    }
    public func removeCurrent() {
        files.remove(at: index)
        if files.isEmpty { files.append(File(name: "Notepad.txt", text: "")) }
        index = min(index, files.count - 1)
    }
}
