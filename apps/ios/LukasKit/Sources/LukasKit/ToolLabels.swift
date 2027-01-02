// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import Foundation

/// What a tool is called for a person. The words come from the dashboard (Labels.generated.swift).
public enum ToolLabels {
    struct Forms: Sendable { var done: String; var running: String; var request: String }
    struct Entry: Sendable { var icon: String; var de: Forms; var en: Forms }
    public enum Form: Sendable { case done, running, request }

    /// Only the hosted Lukas has it. In the dashboard, a person removes a memory on its page.
    private static let hosted = ["cloud_computer": Entry(icon: "desktopcomputer",
                                     de: .init(done: "Cloud-Rechner", running: "Arbeitet am Cloud-Rechner", request: "Cloud-Rechner verwenden"),
                                     en: .init(done: "Cloud computer", running: "Using the cloud computer", request: "Use the cloud computer")),
                                 "plan_job": Entry(icon: "clock", de: .init(done: "Auftrag geplant", running: "Plant einen Auftrag", request: "Auftrag planen"), en: .init(done: "Planned a job", running: "Planning a job", request: "Plan a job")),
                                 "list_jobs": Entry(icon: "clock", de: .init(done: "Aufträge angesehen", running: "Sieht die Aufträge an", request: "Aufträge ansehen"), en: .init(done: "Looked at the jobs", running: "Looking at the jobs", request: "Look at the jobs")),
                                 "delete_job": Entry(icon: "clock", de: .init(done: "Auftrag gelöscht", running: "Löscht einen Auftrag", request: "Auftrag löschen"), en: .init(done: "Deleted a job", running: "Deleting a job", request: "Delete a job")),
                                 "skill_mcp_connect": Entry(icon: "globe", de: .init(done: "MCP-Verbindung geprüft", running: "Prüft die MCP-Verbindung", request: "MCP-Verbindung einrichten"), en: .init(done: "Checked MCP connection", running: "Checking MCP connection", request: "Set up MCP connection")),
                                 "skill_mcp_call": Entry(icon: "globe", de: .init(done: "Werkzeuganfrage bearbeitet", running: "Fragt das Skill-Werkzeug ab", request: "Skill-Werkzeug verwenden"), en: .init(done: "Processed tool request", running: "Querying skill tool", request: "Use skill tool")),
                                 "computer_dependencies": Entry(icon: "terminal", de: .init(done: "Pakete abgefragt", running: "Prüft installierte Pakete", request: "Pakete prüfen"), en: .init(done: "Queried packages", running: "Checking installed packages", request: "Check packages")),
                                 "skill_dependencies": Entry(icon: "terminal", de: .init(done: "Skill-Voraussetzungen abgefragt", running: "Prüft die Voraussetzungen des Skills", request: "Voraussetzungen prüfen"), en: .init(done: "Queried skill requirements", running: "Checking skill requirements", request: "Check requirements")),
                                 "computer_project": Entry(icon: "terminal", de: .init(done: "Projekt bearbeitet", running: "Arbeitet am Projekt", request: "Projekt öffnen"), en: .init(done: "Worked on project", running: "Working on project", request: "Open project")),
                                 "computer_run": Entry(icon: "terminal", de: .init(done: "Am Computer gearbeitet", running: "Arbeitet am Computer", request: "Am Computer arbeiten"), en: .init(done: "Worked on his computer", running: "Working on his computer", request: "Work on his computer")),
                                 "computer_write": Entry(icon: "file", de: .init(done: "Datei geschrieben", running: "Schreibt eine Datei", request: "Datei schreiben"), en: .init(done: "Wrote a file", running: "Writing a file", request: "Write a file")),
                                 "computer_download": Entry(icon: "globe", de: .init(done: "Datei heruntergeladen", running: "Lädt eine Datei herunter", request: "Datei herunterladen"), en: .init(done: "Downloaded a file", running: "Downloading a file", request: "Download a file")),
                                 "computer_install": Entry(icon: "terminal", de: .init(done: "Installation bearbeitet", running: "Bereitet die Installation vor", request: "Programm einmalig installieren"), en: .init(done: "Processed installation request", running: "Preparing installation", request: "Install a program once")),
                                 "computer_pdf_create": Entry(icon: "doc.richtext", de: .init(done: "PDF gestaltet", running: "Gestaltet das PDF", request: "PDF gestalten"), en: .init(done: "Designed PDF", running: "Designing PDF", request: "Design PDF")),
                                 "computer_pdf_inspect": Entry(icon: "doc.text.magnifyingglass", de: .init(done: "PDF-Aufbau geprüft", running: "Prüft den PDF-Aufbau", request: "PDF-Aufbau prüfen"), en: .init(done: "Checked PDF layout", running: "Checking PDF layout", request: "Check PDF layout")),
                                 "computer_pdf_revise": Entry(icon: "doc.richtext", de: .init(done: "PDF angepasst", running: "Passt das PDF an", request: "PDF anpassen"), en: .init(done: "Revised PDF", running: "Revising PDF", request: "Revise PDF")),
                                 "computer_pdf_edit": Entry(icon: "doc.text", de: .init(done: "PDF bearbeitet und geprüft", running: "Prüft die PDF-Änderung", request: "PDF bearbeiten"), en: .init(done: "Edited and checked PDF", running: "Checking PDF edit", request: "Edit PDF")),
                                 "computer_give": Entry(icon: "file", de: .init(done: "Datei übergeben", running: "Übergibt eine Datei", request: "Datei übergeben"), en: .init(done: "Handed over a file", running: "Handing over a file", request: "Hand over a file")),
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

    /// A sentence of the server with the names of his tools in words: “browser_do failed” becomes “Work in the browser failed”.
    public static func readable(_ text: String, language: String) -> String {
        text.replacing(#/[a-z][a-z0-9]*(?:_[a-z0-9]+)+/#) { hit in
            entry(String(hit.output)) == nil ? String(hit.output) : language == "de" ? "„\(label(String(hit.output), .request, language: language))“" : "“\(label(String(hit.output), .request, language: language))”"
        }
    }

    /// Name of an SF Symbol.
    public static func symbol(_ tool: String) -> String {
        switch entry(connected(tool)?.name ?? tool)?.icon {
        case "terminal": "terminal"
        case "users": "person.2"
        case "globe": "globe"
        case "search": "magnifyingglass"
        case "desktopcomputer": "desktopcomputer"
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
