// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import Testing
@testable import LukasKit

@Test func openEditorOnly() {
    for s in ["teste mal die computer use funktion und öffne das notepad", "Lukas, öffne den Editor!", "open Notepad", "/ide", "öffne die IDE"] {
        #expect(EditorIntent.opens(s))
    }
    for s in ["öffne Notepad?", "öffne nicht den Editor", "öffne Notepad und schreibe etwas", "open Windows Notepad", "öffne Notepad auf Shadow", "suche nach Notepad", ""] {
        #expect(!EditorIntent.opens(s))
    }
}

@Test @MainActor func separateWorkspaces() {
    let a = Workbench(), b = Workbench()
    a.text = "private"
    let note = a.current.id
    #expect(a.add("hello.py", text: "print(42)"))
    #expect(a.current.language == "python")
    #expect(!a.add("HELLO.PY"))
    #expect(!a.add("../file"))
    #expect(!a.add("large.js", text: String(repeating: "ä", count: 32_769)))
    #expect(b.text.isEmpty)
    a.select(note)
    #expect(a.text == "private")
    a.removeCurrent()
    #expect(a.text == "print(42)")
    a.removeCurrent()
    #expect(a.text.isEmpty)
}
