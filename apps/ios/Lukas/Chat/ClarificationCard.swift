// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import LukasKit
import SwiftUI

/// Lukas asks inside the conversation: tap an answer, write an own one, or leave the decision to him.
struct ClarificationCard: View {
    let question: Clarification
    let answer: ([String]) -> Void
    @State private var drafts: [Draft]
    @State private var at = 0
    @Environment(\.accessibilityReduceMotion) private var still
    @FocusState private var isWriting: Bool

    private struct Draft {
        var picked: [String] = []
        var own = ""
        var answer: String { (picked + [own.trimmingCharacters(in: .whitespacesAndNewlines)]).filter { !$0.isEmpty }.joined(separator: ", ") }
    }

    init(question: Clarification, answer: @escaping ([String]) -> Void) {
        self.question = question
        self.answer = answer
        _drafts = State(initialValue: question.questions.map { _ in Draft() })
    }

    var body: some View {
        let current = question.questions[at]
        VStack(alignment: .leading, spacing: 15) {
            HStack {
                Text(t("Lukas asks you", "Lukas fragt dich")).font(.footnote.weight(.semibold)).foregroundStyle(.glowText)
                Spacer(minLength: 0)
                if question.questions.count > 1 {
                    Text(t("\(at + 1) of \(question.questions.count)", "\(at + 1) von \(question.questions.count)")).font(.footnote).foregroundStyle(.muted).contentTransition(.numericText())
                }
            }
            VStack(alignment: .leading, spacing: 15) {
                Text(current.text).font(.headline).foregroundStyle(.ink).fixedSize(horizontal: false, vertical: true).accessibilityAddTraits(.isHeader)
                if !current.options.isEmpty {
                    VStack(spacing: 8) {
                        ForEach(Array(current.options.enumerated()), id: \.offset) { number, option in
                            row(option, number: number + 1, isRecommended: current.recommended == number + 1, in: current)
                        }
                    }
                }
            }
            .id(at).transition(still ? .opacity : .asymmetric(insertion: .offset(x: 34).combined(with: .opacity), removal: .offset(x: -34).combined(with: .opacity)))
            own(current)
            HStack {
                if at > 0 { Button(t("Back", "Zurück")) { move(to: at - 1) } }
                Spacer(minLength: 0)
                Button(t("Lukas decides", "Lukas entscheidet")) { proceed(Draft(picked: [t("You decide.", "Entscheide du.")])) }.accessibilityIdentifier("lukas-decides")
            }
            .font(.subheadline.weight(.medium)).foregroundStyle(.muted).buttonStyle(.plain).frame(minHeight: 32)
        }
        .padding(18).cardSurface()
        .sensoryFeedback(.selection, trigger: drafts.map(\.picked))
        .accessibilityElement(children: .contain).accessibilityIdentifier("clarification")
    }

    private func row(_ option: Clarification.Option, number: Int, isRecommended: Bool, in current: Clarification.Question) -> some View {
        let isChosen = drafts[at].picked.contains(option.text)
        return Button {
            if current.allowsMany {
                if isChosen { drafts[at].picked.removeAll { $0 == option.text } } else { drafts[at].picked.append(option.text) }
            } else { proceed(Draft(picked: [option.text])) }
        } label: {
            HStack(spacing: 12) {
                ZStack {
                    if isChosen { Image(systemName: "checkmark").font(.footnote.weight(.bold)) } else { Text("\(number)").font(.footnote.weight(.semibold)) }
                }
                .foregroundStyle(isChosen ? Color.onAction : Color.glowText).frame(width: 30, height: 30).background(isChosen ? Color.action : Color.glowSoft, in: .circle)
                VStack(alignment: .leading, spacing: 2) {
                    Text(option.text).font(.subheadline.weight(.semibold)).foregroundStyle(.ink)
                    if let note = option.note, !note.isEmpty { Text(note).font(.footnote).foregroundStyle(.muted) }
                    if isRecommended { Text(t("Recommended", "Empfohlen")).font(.caption.weight(.semibold)).foregroundStyle(.glowText) }
                }
                .multilineTextAlignment(.leading)
                Spacer(minLength: 0)
            }
            .padding(.horizontal, 12).padding(.vertical, 11).frame(minHeight: 52)
            .overlay { RoundedRectangle(cornerRadius: 17, style: .continuous).strokeBorder(isChosen ? Color.action : Color.line) }
            .contentShape(.rect)
        }
        .buttonStyle(.plain).accessibilityAddTraits(isChosen ? .isSelected : []).accessibilityIdentifier("answer-\(number)")
    }

    private func own(_ current: Clarification.Question) -> some View {
        HStack(alignment: .bottom, spacing: 8) {
            TextField(t("Own answer …", "Eigene Antwort …"), text: $drafts[at].own, axis: .vertical).lineLimit(1...5).focused($isWriting)
                .font(.subheadline).padding(.vertical, 12)
            if !drafts[at].answer.isEmpty {
                Button { proceed(current.allowsMany ? drafts[at] : Draft(own: drafts[at].own)) } label: {
                    Image(systemName: at == question.questions.count - 1 ? "arrow.up" : "arrow.right").font(.footnote.weight(.bold)).foregroundStyle(.onAction)
                        .frame(width: 32, height: 32).background(Color.action, in: .circle).frame(width: 40, height: 44)
                }
                .buttonStyle(.plain).accessibilityLabel(at == question.questions.count - 1 ? t("Send reply", "Antwort senden") : t("Next question", "Nächste Frage"))
                .accessibilityIdentifier("send-answer")
            }
        }
        .padding(.leading, 15).padding(.trailing, 4).background(Color.sunken, in: .rect(cornerRadius: 22, style: .continuous))
    }

    private func proceed(_ next: Draft) {
        drafts[at] = next
        guard !next.answer.isEmpty else { return }
        if at < question.questions.count - 1 { return move(to: at + 1) }
        if let open = drafts.firstIndex(where: { $0.answer.isEmpty }) { return move(to: open) }
        isWriting = false
        answer(drafts.map(\.answer))
    }

    private func move(to number: Int) {
        isWriting = false
        withAnimation(.smooth(duration: 0.35)) { at = number }
    }
}
