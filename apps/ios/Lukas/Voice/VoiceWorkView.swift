// SPDX-FileCopyrightText: 2027 Issa Hareb
// SPDX-License-Identifier: AGPL-3.0-only
import SwiftUI
import LukasKit

/// Only tool lifecycle events. Never display raw arguments, model thoughts or results.
struct VoiceWorkView: View {
    private struct Row: Identifiable {
        let id:Int
        let kind, target, state:String

        init(_ row: VoiceActivity.Row) {
            id=row.id
            kind=row.kind
            target=row.target
            state=row.state
        }

        init(_ index:Int, _ tool:String, _ input:String, _ ok:Bool?) {
            id=index
            state=ok.map { $0 ? "returned" : "failed" } ?? "running"
            let data=(try? JSONSerialization.jsonObject(with:Data(input.utf8))) as? [String:Any]
            var name=""
            if tool.hasPrefix("github_") {
                kind="github"
                if let repo=data?["repo"] as? String,
                   repo.range(of:#"^(?:[a-zA-Z0-9-]{1,39}/)?[a-zA-Z0-9_.-]{1,100}$"#,options:.regularExpression) != nil {
                    name=repo
                    if let pull=data?["pull"] as? Int, pull>0 { name+=" #\(pull)" }
                }
            } else if tool == "web_search" || tool.contains("research") { kind="search" }
            else if tool.hasPrefix("browser") || tool == "fetch_url" || tool == "browse_page" {
                kind="browser"
                let first=(data?["schritte"] as? [[String:Any]])?.first
                if let raw=(data?["url"] ?? first?["url"]) as? String,
                   let url=URL(string:raw), ["https","http"].contains(url.scheme ?? "") {
                    name=String((url.host ?? "").prefix(120))
                }
            } else if tool.contains("memory") { kind="memory" }
            else if tool.contains("email") { kind="mail" }
            else if tool.contains("computer") || tool.contains("command") { kind="computer" }
            else if tool.hasPrefix("mcp") { kind="connector" }
            else { kind="tool" }
            target=name
        }

        var label:String {
            switch kind {
            case "github": "GitHub"
            case "search": t("Web search","Webrecherche")
            case "browser": t("Website","Webseite")
            case "memory": t("Memory","Gedächtnis")
            case "mail": t("Email","E-Mail")
            case "computer": t("Computer","Computer")
            case "connector": t("Connection","Verbindung")
            default: t("Tool","Werkzeug")
            }
        }
        var detail:String {
            switch state {
            case "running":t("Running","Läuft")
            case "returned":t("Response received","Antwort erhalten")
            case "failed":t("Failed","Fehlgeschlagen")
            default:t("Unconfirmed","Unbestätigt")
            }
        }
    }

    private let title:String?
    private let rows:[Row]

    static func phase(_ chat:ChatModel)->String {
        if chat.isCatchingUp { return t("Retrieving status","Status wird abgerufen") }
        guard let turn=chat.turn else { return t("Request","Anfrage") }
        if turn.frontier?.isOpen == true { return t("Approval required","Freigabe nötig") }
        if turn.runningTool != nil { return t("Using a tool","Werkzeugaufruf") }
        switch turn.phase {
        case .starting:return t("Sending request","Anfrage wird gesendet")
        case .thinking:return t("Thinking","Lukas denkt nach")
        case .working:return t("Evaluating results","Ergebnisse werden ausgewertet")
        case .writing:return t("Writing an answer","Lukas formuliert die Antwort")
        case .checking:return t("Checking the answer","Lukas prüft die Antwort")
        case .finished:return t("Answer received","Antwort erhalten")
        }
    }

    init(chat:ChatModel,finished:Bool) {
        let steps:[WorkStep]
        if let turn=chat.turn {
            steps=turn.entries.compactMap { if case .step(let step) = $0 { step } else { nil } }
        } else if finished,chat.messages.last?.role == .assistant {
            steps=chat.messages.last?.steps ?? []
        } else { steps=[] }
        var events=steps.enumerated().compactMap { i,step in
            step.isThought ? nil : Row(i,step.tool,step.input,step.ok)
        }
        if let running=chat.turn?.runningTool { events.append(Row(steps.count,running.tool,running.input,nil)) }
        rows=events
        title=finished && events.isEmpty ? t("No tool call reported","Kein Werkzeugaufruf gemeldet") : nil
    }

    init(voice:VoiceModel) {
        let report=voice.activity
        rows=report?.rows.map { Row($0) } ?? []
        if voice.statusUnavailable {
            title=t("Work status unavailable","Arbeitsstatus nicht verfügbar")
            return
        }
        let seconds=" · \(report?.seconds ?? 0) s"
        switch report?.phase {
        case "accepted":title=t("Request received","Auftrag eingegangen")+seconds
        case "thinking":title=t("Thinking","Lukas denkt nach")+seconds
        case "working":title=t("Using a tool","Werkzeugaufruf")+seconds
        case "evaluating":title=t("Evaluating results","Ergebnisse werden ausgewertet")+seconds
        case "approval":title=t("Approval required","Freigabe nötig")
        case "answered":title=t("Server answer received","Serverantwort liegt vor")
        case "noTools":title=t("Answered without tools","Antwort ohne Werkzeugaufruf")
        case "unverified":title=t("GitHub read unconfirmed","GitHub-Abruf unbestätigt")
        case "access":title=t("GitHub read failed","GitHub-Abruf fehlgeschlagen")
        case "failed":title=t("Request failed","Auftrag fehlgeschlagen")
        default:title=voice.receivedInput ? t("No server task confirmed","Kein Serverauftrag bestätigt") : nil
        }
    }

    var body: some View {
        if title != nil || !rows.isEmpty {
            VStack(spacing:5) {
                if let title { Text(title).font(.subheadline.weight(.medium)).monospacedDigit() }
                ForEach(rows.suffix(3)) { row in
                    HStack(spacing:6) {
                        if row.state == "running" { ProgressView().controlSize(.small) }
                        else { Image(systemName:row.state == "returned" ? "arrow.down.circle" : "exclamationmark.triangle") }
                        Text(row.label+(row.target.isEmpty ? "" : " · "+row.target)).lineLimit(1).truncationMode(.middle)
                        Spacer(minLength:2)
                        Text(row.detail).foregroundStyle(.secondary)
                    }.font(.caption).accessibilityElement(children:.combine)
                }
            }.accessibilityIdentifier("voice-activity")
        }
    }
}
