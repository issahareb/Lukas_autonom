// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import LukasKit
import SwiftUI

/// Small, non-executing typesetter. Unsupported TeX remains available as plain text.
struct FormulaCard: View {
    let source: String
    @State private var raw = false
    var body: some View {
        VStack(alignment:.leading,spacing:8) {
            ScrollView(.horizontal,showsIndicators:false) {
                if raw { Text(source).font(.system(.body,design:.monospaced)).textSelection(.enabled) }
                else {
                    VStack(alignment:.leading) {
                        ForEach(Array(source.split(separator:"\n").enumerated()),id:\.offset) { _,line in
                            FormulaLine(text:String(line))
                        }
                    }
                }
            }
            Button(raw ? t("Show formula","Formel anzeigen") : t("Show notation","Schreibweise anzeigen")) { raw.toggle() }
                .font(.caption)
        }.padding().background(Color.sunken,in:RoundedRectangle(cornerRadius:16))
    }
}
private struct FormulaLine: View {
    let text: String
    private enum Part { case text(String), fraction(String,String), power(String,Bool) }
    private var parts: [Part] {
        let substitutions = ["\\pi":"π","\\times":"×","\\cdot":"·","\\leq":"≤","\\geq":"≥","\\neq":"≠","\\sum":"∑","\\infty":"∞","\\alpha":"α","\\beta":"β","\\Delta":"Δ","\\pm":"±"]
        var line = text
        for (old,new) in substitutions { line = line.replacingOccurrences(of:old,with:new) }
        var rest = line[...]
        var result: [Part] = []
        var plain = ""
        func argument(_ input: inout Substring) -> String? {
            guard let first = input.first else { return nil }
            guard first == "{" else { return String(input.removeFirst()) }
            guard let end = input.firstIndex(of:"}") else { return nil }
            let value = input[..<end].dropFirst()
            guard !value.contains("{") else { return nil }
            input = input[input.index(after:end)...]
            return String(value)
        }
        func flush() { if !plain.isEmpty { result.append(.text(plain)); plain = "" } }
        while let char = rest.first {
            if rest.hasPrefix("\\frac") {
                var copy = rest.dropFirst(5)
                if let a = argument(&copy), let b = argument(&copy) {
                    flush(); result.append(.fraction(a,b)); rest = copy; continue
                }
            }
            if rest.hasPrefix("\\sqrt") {
                var copy = rest.dropFirst(5)
                if let a = argument(&copy) { plain += "√(" + a + ")"; rest = copy; continue }
            }
            if char == "^" || char == "_" {
                var copy = rest.dropFirst()
                if let a = argument(&copy) { flush(); result.append(.power(a,char == "^")); rest = copy; continue }
            }
            plain.append(rest.removeFirst())
        }
        flush()
        return result
    }
    var body: some View {
        HStack(spacing:2) {
            ForEach(Array(parts.enumerated()),id:\.offset) { _,part in
                switch part {
                case .text(let s): Text(s)
                case .power(let s,let up): Text(s).font(.caption).offset(y:up ? -7 : 6)
                case .fraction(let top,let bottom):
                    VStack(spacing:2) {
                        Text(top).padding(.horizontal,4)
                        Divider().overlay(Color.primary)
                        Text(bottom).padding(.horizontal,4)
                    }.fixedSize().font(.body)
                }
            }
        }.font(.system(.title3,design:.serif)).padding(.vertical,8).accessibilityElement(children:.ignore).accessibilityLabel(text)
    }
}
