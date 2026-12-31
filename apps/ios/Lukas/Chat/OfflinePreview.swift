// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import SwiftUI
import WebKit

/// Static preview of an untrusted draft. No script bridge, network, persistent store or file base.
struct OfflinePreview: UIViewRepresentable {
    let html: String

    final class Guard: NSObject, WKNavigationDelegate {
        func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction,
                     decisionHandler: @escaping @MainActor @Sendable (WKNavigationActionPolicy) -> Void) {
            decisionHandler(action.navigationType == .other && action.request.url?.absoluteString == "about:blank" ? .allow : .cancel)
        }
    }

    func makeCoordinator() -> Guard { Guard() }
    func makeUIView(context: Context) -> WKWebView {
        let config = WKWebViewConfiguration()
        config.websiteDataStore = .nonPersistent()
        config.defaultWebpagePreferences.allowsContentJavaScript = false
        let view = WKWebView(frame: .zero, configuration: config)
        view.navigationDelegate = context.coordinator
        view.allowsLinkPreview = false
        let rules = #"[{"trigger":{"url-filter":".*"},"action":{"type":"block"}}]"#
        let header = """
        <!doctype html><meta charset="utf-8">
        <meta http-equiv="Content-Security-Policy" content="default-src 'none'; base-uri 'none'; form-action 'none'; style-src 'unsafe-inline'; frame-src 'none'">
        <meta name="viewport" content="width=device-width, initial-scale=1">
        """
        let draft = html
        let failure = t("Preview unavailable", "Vorschau nicht verfügbar")
        WKContentRuleListStore.default().compileContentRuleList(forIdentifier: "LukasOffline", encodedContentRuleList: rules) { [weak view] list, _ in
            guard let view else { return }
            guard let list else { view.loadHTMLString(header + failure, baseURL: nil); return }
            view.configuration.userContentController.add(list)
            view.loadHTMLString(header + draft, baseURL: nil)
        }
        return view
    }

    func updateUIView(_ uiView: WKWebView, context: Context) {}
}
