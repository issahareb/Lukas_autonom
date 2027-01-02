// SPDX-License-Identifier: AGPL-3.0-only
import LukasKit
import SwiftUI
import UIKit

// The overlay never becomes key. Only the 44pt handle participates in hit testing.
private final class FeedbackOverlay: UIWindow {
    weak var handle: UIView?
    override var canBecomeKey: Bool { false }
    override func hitTest(_ point: CGPoint, with event: UIEvent?) -> UIView? {
        guard let handle, !handle.isHidden, handle.alpha > 0.01 else { return nil }
        return handle.hitTest(handle.convert(point, from: self), with: event)
    }
}

private final class EdgeController: UIViewController {
    private let defaults = UserDefaults.standard
    private var right = UserDefaults.standard.object(forKey: "feedback.right") as? Bool ?? true
    private var fraction = UserDefaults.standard.object(forKey: "feedback.y") as? Double ?? 0.57
    private var start = CGPoint.zero
    private var keyboard: CGRect?
    let button = UIButton(type: .custom)
    var tapped: (() -> Void)?

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = .clear
        view.isAccessibilityElement = false
        let circle = UIVisualEffectView(effect: UIBlurEffect(style: .systemThinMaterial))
        circle.isUserInteractionEnabled = false
        circle.frame = CGRect(x: 5, y: 5, width: 34, height: 34)
        circle.layer.cornerRadius = 17
        circle.clipsToBounds = true
        circle.layer.borderWidth = 0.7
        circle.layer.borderColor = UIColor.systemGray.withAlphaComponent(0.55).cgColor
        let icon = UIImageView(image: UIImage(systemName: "bubble.left.and.text.bubble.right.fill",
            withConfiguration: UIImage.SymbolConfiguration(pointSize: 16, weight: .medium)))
        icon.tintColor = .label
        icon.contentMode = .center
        icon.frame = circle.bounds
        circle.contentView.addSubview(icon)
        button.addSubview(circle)
        button.frame.size = CGSize(width: 44, height: 44)
        button.accessibilityIdentifier = "feedback-edge"
        button.accessibilityLabel = t("Feedback", "Feedback")
        button.accessibilityHint = t("Tap to write. Drag along either edge.", "Tippen zum Schreiben. Am Rand verschieben.")
        button.accessibilityCustomActions = [
            UIAccessibilityCustomAction(name: t("Switch side", "Seite wechseln"), target: self, selector: #selector(switchSide)),
            UIAccessibilityCustomAction(name: t("Move up", "Höher"), target: self, selector: #selector(up)),
            UIAccessibilityCustomAction(name: t("Move down", "Tiefer"), target: self, selector: #selector(down))
        ]
        let pan = UIPanGestureRecognizer(target: self, action: #selector(drag(_:)))
        pan.maximumNumberOfTouches = 1
        pan.cancelsTouchesInView = true
        button.addGestureRecognizer(pan)
        button.addTarget(self, action: #selector(open), for: .touchUpInside)
        view.addSubview(button)
        NotificationCenter.default.addObserver(self, selector: #selector(keyboardChanged(_:)), name: UIResponder.keyboardWillChangeFrameNotification, object: nil)
        NotificationCenter.default.addObserver(self, selector: #selector(keyboardChanged(_:)), name: UIResponder.keyboardWillHideNotification, object: nil)
        NotificationCenter.default.addObserver(self, selector: #selector(dim), name: UIAccessibility.reduceTransparencyStatusDidChangeNotification, object: nil)
        dim()
    }

    override func viewDidLayoutSubviews() { super.viewDidLayoutSubviews(); place() }
    private var limits: (left: CGFloat, right: CGFloat, top: CGFloat, bottom: CGFloat) {
        let safe = view.safeAreaInsets
        let top = safe.top + 68
        var bottom = view.bounds.height - safe.bottom - 103
        if let keyboard, let window = view.window {
            let frame = window.convert(keyboard, from: window.screen.coordinateSpace)
            if frame.intersects(window.bounds) { bottom = min(bottom, frame.minY - 96) }
        }
        // Keep the first few points free for the system back gesture.
        return (safe.left + 29, view.bounds.width - safe.right - 29, top, max(top, bottom))
    }
    private func place() {
        let b = limits
        button.center = CGPoint(x: right ? b.right : b.left, y: b.top + CGFloat(fraction) * (b.bottom - b.top))
    }
    @objc private func keyboardChanged(_ event: Notification) {
        keyboard = event.name == UIResponder.keyboardWillHideNotification ? nil :
            (event.userInfo?[UIResponder.keyboardFrameEndUserInfoKey] as? NSValue)?.cgRectValue
        place()
    }
    @objc private func open() { tapped?() }
    @objc private func dim() { button.alpha = UIAccessibility.isReduceTransparencyEnabled || UIAccessibility.isDarkerSystemColorsEnabled ? 0.96 : 0.42 }
    private func save() {
        defaults.set(right, forKey: "feedback.right")
        defaults.set(fraction, forKey: "feedback.y")
        place()
    }
    @objc private func switchSide() -> Bool { right.toggle(); save(); return true }
    @objc private func up() -> Bool { fraction = max(0, fraction - 0.12); save(); return true }
    @objc private func down() -> Bool { fraction = min(1, fraction + 0.12); save(); return true }
    @objc private func drag(_ pan: UIPanGestureRecognizer) {
        switch pan.state {
        case .began:
            start = button.center
            button.alpha = 0.96
            fallthrough
        case .changed, .ended:
            let delta = pan.translation(in: view), b = limits
            let x = start.x + delta.x
            if x > view.bounds.midX + 14 { right = true }
            if x < view.bounds.midX - 14 { right = false }
            if b.bottom > b.top { fraction = Double(min(1, max(0, (start.y + delta.y - b.top) / (b.bottom - b.top)))) }
            place()
            if pan.state == .ended { save(); dim() }
        default: save(); dim()
        }
    }
}

struct FeedbackAnchor: UIViewRepresentable {
    let app: AppState
    let visible: Bool
    let enabled: Bool

    func makeUIView(context: Context) -> Anchor { Anchor() }
    func updateUIView(_ anchor: Anchor, context: Context) { anchor.configure(app, visible && enabled) }
    static func dismantleUIView(_ anchor: Anchor, coordinator: ()) { anchor.removeOverlay() }

    final class Anchor: UIView {
        private weak var app: AppState?
        private var overlay: FeedbackOverlay?
        private var visible = false
        private weak var form: UIViewController?
        private weak var session: HTTPLukas?

        override func didMoveToWindow() { super.didMoveToWindow(); if window == nil { removeOverlay() } else { refresh() } }
        func configure(_ app: AppState, _ visible: Bool) {
            if session !== (app.service as? HTTPLukas) || app.isSignedOut {
                form?.dismiss(animated: false)
                form = nil
            }
            session = app.service as? HTTPLukas
            self.app = app
            self.visible = visible
            refresh()
        }
        func removeOverlay() { overlay?.isHidden = true; overlay?.rootViewController = nil; overlay = nil }
        private func refresh() {
            guard visible, session != nil, let scene = window?.windowScene else { removeOverlay(); return }
            if overlay?.windowScene !== scene {
                removeOverlay()
                let panel = FeedbackOverlay(windowScene: scene)
                let controller = EdgeController()
                panel.backgroundColor = .clear
                panel.windowLevel = .normal + 0.5
                panel.rootViewController = controller
                panel.handle = controller.button
                controller.tapped = { [weak self] in self?.open() }
                overlay = panel
            }
            overlay?.isHidden = form != nil
        }
        private func open() {
            guard visible, let app, !app.isLocked, !app.isSignedOut, let session,
                  session === (app.service as? HTTPLukas), form == nil,
                  var presenter = window?.rootViewController else { return }
            while let next = presenter.presentedViewController { presenter = next }
            guard !(presenter is UIAlertController), !presenter.isBeingDismissed,
                  !presenter.isBeingPresented, presenter.viewIfLoaded?.window != nil else { return }
            let editor = FeedbackEditor(service: session, snapshot: app.feedback.snapshot(app))
                .environment(app)
                .onDisappear { [weak self] in self?.form = nil; self?.refresh() }
            let sheet = UIHostingController(rootView: editor)
            sheet.modalPresentationStyle = .pageSheet
            sheet.isModalInPresentation = true
            sheet.sheetPresentationController?.detents = [.medium(), .large()]
            form = sheet
            overlay?.isHidden = true
            presenter.present(sheet, animated: true)
        }
    }
}
