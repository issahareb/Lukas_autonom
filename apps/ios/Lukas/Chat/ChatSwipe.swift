// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import LukasKit
import SwiftUI
import UIKit

/// A finger to the right, anywhere in the chat, pulls the conversations in and carries them along.
/// Scrolling, sliders, charts, wide tables and the letters somebody marks keep their own finger.
struct ChatSwipe: UIViewRepresentable {
    let app: AppState

    func makeUIView(context: Context) -> Holder { Holder(app: app) }
    func updateUIView(_ view: Holder, context: Context) {}
    static func dismantleUIView(_ view: Holder, coordinator: ()) { view.leave() }

    @MainActor final class Holder: UIView, UIGestureRecognizerDelegate {
        private let app: AppState
        private let pull = UIPanGestureRecognizer()
        private var since: TimeInterval = 0

        init(app: AppState) {
            self.app = app
            super.init(frame: .zero)
            pull.maximumNumberOfTouches = 1
            pull.delegate = self
            pull.addTarget(self, action: #selector(pulled))
        }
        required init?(coder: NSCoder) { nil }

        /// The window sees every finger, wherever in the chat it lands.
        override func didMoveToWindow() {
            super.didMoveToWindow()
            leave()
            window?.addGestureRecognizer(pull)
        }
        func leave() { pull.view?.removeGestureRecognizer(pull) }
        override func point(inside point: CGPoint, with event: UIEvent?) -> Bool { false }

        private var isFree: Bool {
            app.service != nil && app.tab == .chat && !app.showsChats && !app.showsTools && !app.isLocked && !app.isArriving && app.voice == nil
                && app.brain.entry == nil && window?.rootViewController?.presentedViewController == nil
        }

        func gestureRecognizer(_ recognizer: UIGestureRecognizer, shouldReceive touch: UITouch) -> Bool {
            since = touch.timestamp
            guard isFree else { return false }
            var view = touch.view
            while let one = view {
                if one is UISlider || one is UITextInput && one.isFirstResponder { return false }
                // A wide table or a row of files moves sideways itself.
                if let room = one as? UIScrollView, room.isScrollEnabled, room.contentSize.width > room.bounds.width + 1 { return false }
                view = one.superview
            }
            return !OwnSwipe.holds(touch.location(in: nil), in: window)
        }

        override func gestureRecognizerShouldBegin(_ recognizer: UIGestureRecognizer) -> Bool {
            guard recognizer === pull else { return super.gestureRecognizerShouldBegin(recognizer) }
            let way = pull.velocity(in: window)
            return isFree && SidePull.begins(right: way.x, down: way.y, held: ProcessInfo.processInfo.systemUptime - since)
        }

        @objc private func pulled() {
            guard let window else { return }
            let width = SidePull.width(on: window.bounds.width - window.safeAreaInsets.left - window.safeAreaInsets.right)
            let share = SidePull.share(moved: pull.translation(in: window).x, width: width)
            switch pull.state {
            case .began, .changed: app.chatsPull = share
            case .ended where SidePull.opens(share: share, speed: pull.velocity(in: window).x): ChatSidebar.open(app)
            case .ended, .cancelled, .failed:
                withAnimation(.smooth(duration: 0.28)) { app.chatsPull = 0 } completion: { [app] in if app.chatsPull == 0 { app.chatsPull = nil } }
            default: break
            }
        }
    }
}

/// A place in the chat that uses a sideways finger itself, like a chart or a slider.
private struct OwnSwipe: UIViewRepresentable {
    private static let places = NSHashTable<UIView>.weakObjects()
    @MainActor static func holds(_ finger: CGPoint, in window: UIWindow?) -> Bool {
        places.allObjects.contains { $0.window != nil && $0.window === window && $0.convert($0.bounds, to: nil).contains(finger) }
    }
    func makeUIView(context: Context) -> UIView {
        let view = UIView()
        view.isUserInteractionEnabled = false
        Self.places.add(view)
        return view
    }
    func updateUIView(_ view: UIView, context: Context) {}
}

extension View {
    /// Here a sideways finger does not open the conversations.
    func keepsSwipe() -> some View { background { OwnSwipe().accessibilityHidden(true) } }
}
