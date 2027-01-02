// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import LukasKit
import SwiftUI
import WebKit

/// The real line: WebKit already speaks WebRTC, so the app needs no second copy of it. Voice.html does the work.
@MainActor
final class VoiceLine: NSObject, VoiceWire, WKScriptMessageHandler, WKNavigationDelegate, WKUIDelegate {
    /// It has to be on the screen, or the system would put it to sleep.
    let view: WKWebView
    /// Microphones are only for safe pages. The address is never loaded.
    private static let place = URL(string: "https://voice.lukas.invalid/")!
    private var signal: (@MainActor (VoiceSignal) -> Void)?

    override init() {
        let setup = WKWebViewConfiguration()
        setup.allowsInlineMediaPlayback = true
        setup.mediaTypesRequiringUserActionForPlayback = []
        setup.websiteDataStore = .nonPersistent()
        view = WKWebView(frame: CGRect(x: 0, y: 0, width: 1, height: 1), configuration: setup)
        super.init()
        view.navigationDelegate = self
        view.uiDelegate = self
        view.isUserInteractionEnabled = false
        view.accessibilityElementsHidden = true
    }

    func start(_ signal: @escaping @MainActor (VoiceSignal) -> Void) {
        self.signal = signal
        guard let file = Bundle.main.url(forResource: "Voice", withExtension: "html"), let page = try? String(contentsOf: file, encoding: .utf8) else { return signal(.lost) }
        // The page holds this object, so it is let go in `stop`.
        view.configuration.userContentController.add(self, name: "voice")
        view.loadHTMLString(page, baseURL: Self.place)
    }

    func accept(_ sdp: String) { run("accept", sdp) }
    func mute(_ isMuted: Bool) { run("mute", isMuted) }

    func stop() {
        guard signal != nil else { return }
        signal = nil
        run("hangUp")
        // The goodbye goes out first. Then the microphone is free for sure.
        Task { [view] in
            try? await Task.sleep(for: .milliseconds(600))
            view.configuration.userContentController.removeAllScriptMessageHandlers()
            view.loadHTMLString("", baseURL: nil)
        }
    }

    private func run(_ function: String, _ values: Any...) {
        guard let data = try? JSONSerialization.data(withJSONObject: values), let list = String(data: data, encoding: .utf8) else { return }
        view.evaluateJavaScript("\(function)(...\(list))") { _, _ in }
    }

    // MARK: What the page says

    func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
        guard message.frameInfo.isMainFrame, let body = message.body as? [String: Any] else { return }
        switch body["kind"] as? String {
        case "ready": signal?(.ready)
        case "offer": if let sdp = body["sdp"] as? String { signal?(.offer(sdp)) }
        case "event": if let text = body["text"] as? String { signal?(.event(text)) }
        case "level": signal?(.level(mine: body["mine"] as? Double ?? 0, his: body["his"] as? Double ?? 0))
        case "noMicrophone": signal?(.noMicrophone)
        case "lost": signal?(.lost)
        default: break
        }
    }

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) { if signal != nil { run("start") } }
    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) { signal?(.lost) }

    /// The system has asked for the microphone before. This only answers for the page inside the app.
    func webView(_ webView: WKWebView, requestMediaCapturePermissionFor origin: WKSecurityOrigin, initiatedByFrame frame: WKFrameInfo,
                 type: WKMediaCaptureType, decisionHandler: @escaping @MainActor (WKPermissionDecision) -> Void) {
        decisionHandler(type == .microphone && frame.isMainFrame && origin.host == Self.place.host() ? .grant : .deny)
    }
}

struct VoiceLineHolder: UIViewRepresentable {
    let line: VoiceLine
    func makeUIView(context: Context) -> WKWebView { line.view }
    func updateUIView(_ view: WKWebView, context: Context) {}
}
