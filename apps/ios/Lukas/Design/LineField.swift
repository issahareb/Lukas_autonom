// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import SwiftUI
import UIKit

/// One line to write in that stays while the question above it changes. With the text field of SwiftUI the
/// keyboard would go down after every "Done" and come up again for the next question.
struct LineField: UIViewRepresentable {
    struct Kind: Equatable {
        var keyboard = UIKeyboardType.default
        var content: UITextContentType?
        var capitals = UITextAutocapitalizationType.sentences
        var corrects = false
    }
    @Binding var text: String
    let placeholder: String
    var kind = Kind()
    var isActive = true
    let done: () -> Void

    func makeCoordinator() -> Owner { Owner(self) }

    func makeUIView(context: Context) -> UITextField {
        let field = UITextField()
        field.font = UIFontMetrics(forTextStyle: .title3).scaledFont(for: .systemFont(ofSize: 20, weight: .semibold))
        field.adjustsFontForContentSizeCategory = true
        field.textColor = UIColor(.ink)
        field.tintColor = UIColor(.glowText)
        field.returnKeyType = .done
        field.delegate = context.coordinator
        field.addTarget(context.coordinator, action: #selector(Owner.changed), for: .editingChanged)
        field.setContentCompressionResistancePriority(.defaultLow, for: .horizontal)
        field.setContentHuggingPriority(.required, for: .vertical)
        return field
    }

    func updateUIView(_ field: UITextField, context: Context) {
        let owner = context.coordinator
        owner.line = self
        if field.text != text { field.text = text }
        field.attributedPlaceholder = NSAttributedString(string: placeholder, attributes: [.foregroundColor: UIColor(.muted).withAlphaComponent(0.7)])
        if owner.kind != kind {
            owner.kind = kind
            field.keyboardType = kind.keyboard
            field.textContentType = kind.content
            field.autocapitalizationType = kind.capitals
            field.autocorrectionType = kind.corrects ? .default : .no
            field.reloadInputViews()
        }
        guard isActive != field.isFirstResponder else { return }
        // While SwiftUI still draws, the field has no window yet.
        Task { @MainActor in
            guard owner.line.isActive == isActive else { return }
            if isActive { field.becomeFirstResponder() } else { field.resignFirstResponder() }
        }
    }

    @MainActor final class Owner: NSObject, UITextFieldDelegate {
        var line: LineField
        var kind: Kind?
        init(_ line: LineField) { self.line = line }

        @objc func changed(_ field: UITextField) {
            let old = line.text, new = field.text ?? ""
            line.text = new
            // A date gets its dots while it is typed.
            if field.text != line.text { field.text = line.text }
            Gaze.shared.typed(old, new)
        }
        func textFieldShouldReturn(_ field: UITextField) -> Bool { line.done(); return false }
    }
}
