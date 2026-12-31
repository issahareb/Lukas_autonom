// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import LukasKit
import SwiftUI
import WebKit

/// A page of the own Lukas server inside the app: studio, plugins, code and more, signed in with the same code.
struct ServerPage: View {
    @Environment(AppState.self) private var app
    @Environment(\.scenePhase) private var phase
    @State private var model: ServerPageModel?

    var body: some View {
        NavigationStack {
            Group {
                if app.isDemo { DemoTool(tool: app.webTool).id(app.webTool).transition(.opacity) } else if let model {
                    ServerView(view: model.view).ignoresSafeArea(edges: .bottom)
                        .overlay { if model.isLoading { ProgressView().controlSize(.large) } }
                        .overlay {
                            if model.failed {
                                ProblemNote(text: t("Lukas cannot be reached.", "Lukas ist nicht erreichbar."), action: (t("Try again", "Nochmal"), { model.reload() }))
                                    .padding(18).frame(maxWidth: .infinity, maxHeight: .infinity).background(Color.paper)
                            }
                        }
                }
            }
            .animation(.smooth(duration: 0.3), value: app.webTool)
            .background(Color.paper)
            .navigationTitle(app.webTool.title).navigationBarTitleDisplayMode(.inline)
            .toolbar {
                if let model, !app.isDemo {
                    ToolbarItem(placement: .topBarLeading) {
                        if model.canGoBack {
                            Button { model.view.goBack() } label: { Image(systemName: "chevron.backward").accessibilityLabel(t("Back", "Zurück")) }.accessibilityIdentifier("page-back")
                        }
                    }
                    ToolbarItem(placement: .topBarTrailing) {
                        Button { model.reload() } label: { Image(systemName: "arrow.clockwise").accessibilityLabel(t("Reload", "Neu laden")) }.accessibilityIdentifier("page-reload")
                    }
                }
            }
        }
        .onChange(of: app.webTool, initial: true) { _, tool in
            guard !app.isDemo else { return }
            if model == nil, let address = app.address, let code = app.serverCode { model = ServerPageModel(address: address, code: code) { app.take($0) } }
            model?.show(tool.path)
        }
        // A sign-in for a plugin ends in the browser. The page shows afterwards that it worked.
        .onChange(of: phase) { _, now in if now == .active { model?.returned() } }
    }
}

private struct ServerView: UIViewRepresentable {
    let view: WKWebView
    func makeUIView(context: Context) -> WKWebView { view }
    func updateUIView(_ view: WKWebView, context: Context) {}
}

/// The web view with the sign-in of this app. It stays on the own server: every other address opens in the browser.
@MainActor @Observable
final class ServerPageModel: NSObject, WKNavigationDelegate, WKUIDelegate, WKScriptMessageHandler {
    private(set) var isLoading = true
    private(set) var failed = false
    private(set) var canGoBack = false
    let view: WKWebView
    private let address: ServerAddress
    private let wish: (PageWish) -> Void
    @ObservationIgnored private var left = false
    /// Where the open tool began. Going back ends here and not in the tool before.
    @ObservationIgnored private var start: WKBackForwardListItem?
    @ObservationIgnored private var watch: NSKeyValueObservation?

    init(address: ServerAddress, code: String, wish: @escaping (PageWish) -> Void) {
        self.address = address
        self.wish = wish
        let setup = WKWebViewConfiguration()
        // Nothing of the page stays on the phone. The code comes from the keychain every time.
        setup.websiteDataStore = .nonPersistent()
        setup.allowsInlineMediaPlayback = true
        view = WKWebView(frame: .zero, configuration: setup)
        super.init()
        if let script = address.signInScript(code: code) {
            view.configuration.userContentController.addUserScript(WKUserScript(source: script, injectionTime: .atDocumentStart, forMainFrameOnly: true))
        }
        view.configuration.userContentController.add(Weak(self), name: "lukas")
        view.navigationDelegate = self
        view.uiDelegate = self
        view.isOpaque = false
        view.backgroundColor = .clear
        view.allowsBackForwardNavigationGestures = true
        watch = view.observe(\.url) { [weak self] _, _ in Task { @MainActor in self?.moved() } }
    }

    func show(_ path: String) {
        failed = false; isLoading = true; canGoBack = false; start = nil
        view.load(URLRequest(url: address.page(path)))
    }
    func reload() {
        failed = false; isLoading = true
        if view.url == nil { show("/") } else { view.reload() }
    }
    func returned() { if left { left = false; reload() } }

    private func moved() { canGoBack = view.canGoBack && start != nil && view.backForwardList.currentItem !== start }

    private func isOwn(_ url: URL) -> Bool { url.absoluteString == "about:blank" || ServerAddress.origin(of: url) == address.origin }
    private func leave(to url: URL) {
        guard ["https", "http", "mailto", "tel"].contains(url.scheme?.lowercased() ?? "") else { return }
        left = true
        UIApplication.shared.open(url)
    }

    // MARK: The page

    func webView(_ view: WKWebView, decidePolicyFor action: WKNavigationAction) async -> WKNavigationActionPolicy {
        guard let url = action.request.url, action.targetFrame?.isMainFrame != false, !isOwn(url) else { return .allow }
        leave(to: url)
        return .cancel
    }
    func webView(_ view: WKWebView, createWebViewWith setup: WKWebViewConfiguration, for action: WKNavigationAction, windowFeatures: WKWindowFeatures) -> WKWebView? {
        if let url = action.request.url { if isOwn(url) { view.load(action.request) } else { leave(to: url) } }
        return nil
    }
    func webView(_ view: WKWebView, didFinish navigation: WKNavigation?) {
        isLoading = false
        if start == nil { start = view.backForwardList.currentItem }
        moved()
    }
    func webView(_ view: WKWebView, didFail navigation: WKNavigation?, withError error: any Error) { stopped(error) }
    func webView(_ view: WKWebView, didFailProvisionalNavigation navigation: WKNavigation?, withError error: any Error) { stopped(error) }
    func webViewWebContentProcessDidTerminate(_ view: WKWebView) { reload() }
    private func stopped(_ error: any Error) {
        isLoading = false
        // Another page came first, or the address went to the browser.
        let known = [NSURLErrorCancelled, 102]
        if !known.contains((error as NSError).code) { failed = true }
    }

    func webView(_ view: WKWebView, runJavaScriptConfirmPanelWithMessage message: String, initiatedByFrame frame: WKFrameInfo) async -> Bool {
        await ask(message, cancels: true)
    }
    func webView(_ view: WKWebView, runJavaScriptAlertPanelWithMessage message: String, initiatedByFrame frame: WKFrameInfo) async {
        _ = await ask(message, cancels: false)
    }
    private func ask(_ message: String, cancels: Bool) async -> Bool {
        guard var top = view.window?.rootViewController else { return false }
        while let next = top.presentedViewController { top = next }
        return await withCheckedContinuation { answer in
            let alert = UIAlertController(title: nil, message: message, preferredStyle: .alert)
            if cancels { alert.addAction(UIAlertAction(title: t("Cancel", "Abbrechen"), style: .cancel) { _ in answer.resume(returning: false) }) }
            alert.addAction(UIAlertAction(title: "OK", style: .default) { _ in answer.resume(returning: true) })
            top.present(alert, animated: true)
        }
    }

    func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
        guard message.frameInfo.isMainFrame, let url = message.frameInfo.request.url, isOwn(url), let found = PageWish(message.body) else { return }
        wish(found)
    }

    /// The web view keeps its handler. Without this it would keep the model, and the model the web view.
    private final class Weak: NSObject, WKScriptMessageHandler {
        weak var model: ServerPageModel?
        init(_ model: ServerPageModel) { self.model = model }
        func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) { model?.userContentController(controller, didReceive: message) }
    }
}

/// The demo has no server. It says what the page is for and how to get there.
private struct DemoTool: View {
    @Environment(AppState.self) private var app
    let tool: Tool
    var body: some View {
        VStack(spacing: 18) {
            Image(systemName: tool.symbol).font(.system(size: 34, weight: .medium)).foregroundStyle(.onGlow)
                .frame(width: 92, height: 92).background(Color.glow, in: .circle).accessibilityHidden(true)
            Text(tool.title).font(.title.weight(.heavy)).accessibilityAddTraits(.isHeader)
            Text(tool.about).font(.body).foregroundStyle(.muted).multilineTextAlignment(.center)
            Button(t("Connect my Lukas", "Meinen Lukas verbinden")) { app.isConnecting = true }.buttonStyle(.action).padding(.top, 6)
            Text(t("This page comes from your own Lukas. The demo has none.", "Diese Seite kommt von deinem eigenen Lukas. In der Demo gibt es keinen.")).font(.footnote).foregroundStyle(.muted).multilineTextAlignment(.center)
        }
        .foregroundStyle(.ink).padding(32).frame(maxWidth: 480, maxHeight: .infinity).frame(maxWidth: .infinity)
        .floatingBottom {}
    }
}
