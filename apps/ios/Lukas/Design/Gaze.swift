// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import LukasKit
import SwiftUI
import UIKit
import UIKit.UIGestureRecognizerSubclass

/// Where the finger is right now. Every Lukas on the screen looks there.
@MainActor
final class Gaze: NSObject {
    static let shared = Gaze()
    private let heads = NSHashTable<HeadPlayer>.weakObjects()
    private var keyboard = CGRect.zero
    private var typing = TypingGaze()

    private override init() {
        super.init()
        NotificationCenter.default.addObserver(self, selector: #selector(keyboardMoved), name: UIResponder.keyboardWillChangeFrameNotification, object: nil)
    }

    func add(_ head: HeadPlayer) { heads.add(head) }

    /// A place in the window.
    func look(at place: CGPoint, calmly: Bool = false) { for head in heads.allObjects { head.follow(place, calmly: calmly) } }

    func releaseFinger(cancelled: Bool) {
        for head in heads.allObjects { head.releaseFinger(cancelled: cancelled) }
    }

    /// The keyboard keeps its touches to itself, but the new letter tells which key it was. Nothing of it is kept.
    func typed(_ old: String, _ new: String) {
        guard keyboard.height > 120, let key = KeyPlace.after(old, new, keyboard: Self.language),
              let key = typing.typed(key, at: ProcessInfo.processInfo.systemUptime) else { return }
        look(at: CGPoint(x: keyboard.minX + key.x * keyboard.width, y: keyboard.minY + key.y * keyboard.height), calmly: true)
    }

    @objc private func keyboardMoved(_ note: Notification) {
        keyboard = note.userInfo?[UIResponder.keyboardFrameEndUserInfoKey] as? CGRect ?? .zero
        // He sees it coming.
        if keyboard.height > 120, keyboard.minY < UIScreen.main.bounds.maxY { look(at: CGPoint(x: keyboard.midX, y: keyboard.minY + keyboard.height * 0.4), calmly: true) }
    }

    private static var language: String {
        UIResponder.writing = nil
        UIApplication.shared.sendAction(#selector(UIResponder.sayWhoWrites), to: nil, from: nil, for: nil)
        return UIResponder.writing?.textInputMode?.primaryLanguage ?? AppLanguage.code
    }
}

private extension UIResponder {
    static weak var writing: UIResponder?
    @objc func sayWhoWrites() { UIResponder.writing = self }
}

/// Watches the fingers without taking anything away from buttons and lists.
struct FingerWatch: UIViewRepresentable {
    func makeUIView(context: Context) -> Holder { Holder() }
    func updateUIView(_ view: Holder, context: Context) {}

    final class Holder: UIView {
        private let watch = Watch(target: nil, action: nil)
        override func didMoveToWindow() {
            super.didMoveToWindow()
            watch.view?.removeGestureRecognizer(watch)
            window?.addGestureRecognizer(watch)
        }
        override func point(inside point: CGPoint, with event: UIEvent?) -> Bool { false }
    }

    final class Watch: UIGestureRecognizer, UIGestureRecognizerDelegate {
        override init(target: Any?, action: Selector?) {
            super.init(target: target, action: action)
            cancelsTouchesInView = false
            delaysTouchesBegan = false
            delaysTouchesEnded = false
            delegate = self
        }
        private func see(_ touches: Set<UITouch>) { if let touch = touches.first { Gaze.shared.look(at: touch.location(in: view)) } }
        private var fingers = Set<UITouch>()
        override func touchesBegan(_ touches: Set<UITouch>, with event: UIEvent) {
            fingers.formUnion(touches)
            see(touches)
        }
        override func touchesMoved(_ touches: Set<UITouch>, with event: UIEvent) { see(touches) }
        private func finish(_ touches: Set<UITouch>, cancelled: Bool) {
            fingers.subtract(touches)
            if !fingers.isEmpty { see(fingers); return }
            Gaze.shared.releaseFinger(cancelled: cancelled)
            state = .failed
        }
        override func touchesEnded(_ touches: Set<UITouch>, with event: UIEvent) { finish(touches, cancelled: false) }
        override func touchesCancelled(_ touches: Set<UITouch>, with event: UIEvent) { finish(touches, cancelled: true) }
        override func reset() {
            if !fingers.isEmpty { fingers.removeAll(); Gaze.shared.releaseFinger(cancelled: true) }
            super.reset()
        }
        // It never wins and never makes anything else wait.
        override func canPrevent(_ other: UIGestureRecognizer) -> Bool { false }
        override func canBePrevented(by other: UIGestureRecognizer) -> Bool { false }
        func gestureRecognizer(_ one: UIGestureRecognizer, shouldRecognizeSimultaneouslyWith other: UIGestureRecognizer) -> Bool { true }
    }
}
