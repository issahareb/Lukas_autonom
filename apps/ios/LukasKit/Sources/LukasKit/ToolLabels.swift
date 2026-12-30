// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import Foundation

/// What a tool is called for a person. The words come from the dashboard (Labels.generated.swift).
public enum ToolLabels {
    struct Forms: Sendable { var done: String; var running: String; var request: String }
    struct Entry: Sendable { var icon: String; var de: Forms; var en: Forms }
    public enum Form: Sendable { case done, running, request }

    /// Only the hosted Lukas has it. In the dashboard, a person removes a memory on its page.
    private static let hosted = ["plan_job": Entry(icon: "clock", de: .init(done: "Auftrag geplant", running: "Plant einen Auftrag", request: "Auftrag planen"), en: .init(done: "Planned a job", running: "Planning a job", request: "Plan a job")),
                                 "list_jobs": Entry(icon: "clock", de: .init(done: "Aufträge angesehen", running: "Sieht die Aufträge an", request: "Aufträge ansehen"), en: .init(done: "Looked at the jobs", running: "Looking at the jobs", request: "Look at the jobs")),
                                 "delete_job": Entry(icon: "clock", de: .init(done: "Auftrag gelöscht", running: "Löscht einen Auftrag", request: "Auftrag löschen"), en: .init(done: "Deleted a job", running: "Deleting a job", request: "Delete a job")),
                                 "forget_memory": Entry(icon: "brain", de: .init(done: "Vergessen", running: "Vergisst etwas", request: "Aus dem Gedächtnis löschen"),
                                                        en: .init(done: "Forgotten", running: "Forgetting something", request: "Remove from memory"))]
    private static func entry(_ name: String) -> Entry? { tools[name] ?? hosted[name] }

    /// A connected service is written mcp__service__tool. Its known tools keep their own label.
    static func connected(_ tool: String) -> (service: String, name: String)? {
        guard let hit = tool.wholeMatch(of: #/mcp__([^_].*?)__(.+)/#) else { return nil }
        let service = hit.1.split { $0 == "_" || $0 == "-" }.joined(separator: " ")
        return (service.prefix(1).uppercased() + service.dropFirst(), String(hit.2))
    }

    public static func label(_ tool: String, _ form: Form, language: String) -> String {
        let service = connected(tool)
        let name = service?.name ?? tool
        guard let entry = entry(name) else {
            return service.map { "\($0.service) · \($0.name.replacingOccurrences(of: "_", with: " "))" } ?? tool.replacingOccurrences(of: "_", with: " ")
        }
        let forms = language == "de" ? entry.de : entry.en
        let text = switch form { case .done: forms.done; case .running: forms.running; case .request: forms.request }
        return service.map { "\($0.service) · \(text)" } ?? text
    }

    /// Name of an SF Symbol.
    public static func symbol(_ tool: String) -> String {
        switch entry(connected(tool)?.name ?? tool)?.icon {
        case "terminal": "terminal"
        case "users": "person.2"
        case "globe": "globe"
        case "search": "magnifyingglass"
        case "brain": "brain"
        case "mail": "envelope"
        case "image": "photo"
        case "heart": "heart"
        case "file": "doc.text"
        case "code": "chevron.left.forwardslash.chevron.right"
        case "target": "target"
        case "phone": "phone"
        case "message": "message"
        case "calendar": "calendar"
        case "chart": "chart.bar"
        case "book": "book"
        case "question": "questionmark.bubble"
        case "wallet": "creditcard"
        case "film": "film"
        case "clock": "clock"
        default: "wrench.and.screwdriver"
        }
    }

    /// Unknown fields keep the name the tool really uses.
    public static func field(_ name: String, language: String) -> String {
        guard let label = fields[name] else { return name }
        return language == "de" ? label.de : label.en
    }

    public static func step(_ action: String, language: String) -> String {
        language == "de" ? action : steps[action] ?? action
    }
}
