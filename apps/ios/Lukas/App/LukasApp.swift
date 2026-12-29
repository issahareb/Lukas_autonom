// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import LukasKit
import SwiftUI
import UserNotifications

@main
struct LukasApp: App {
    @Environment(\.scenePhase) private var phase
    private let app = AppState.shared

    init() { UNUserNotificationCenter.current().delegate = NotificationTaps.shared }

    var body: some Scene {
        WindowGroup {
            RootView()
                .environment(app)
                .tint(.olive)
                .onOpenURL { app.open($0) }
        }
        .onChange(of: phase) { _, now in
            switch now {
            case .active:
                app.chat?.resume()
                Task { await app.unlockOnReturn(); await app.refresh() }
            case .background:
                app.lockIfNeeded()
                Reminders.plan()
            default: break
            }
        }
        .backgroundTask(.appRefresh(Reminders.task)) { await Reminders.check() }
    }
}

struct RootView: View {
    @Environment(AppState.self) private var app
    @Environment(\.scenePhase) private var phase

    var body: some View {
        @Bindable var app = app
        ZStack {
            Color.paper.ignoresSafeArea()
            if app.service == nil { WelcomeView() } else { tabs($app.tab) }
        }
        .sheet(isPresented: .constant(!app.newProviders.isEmpty && !app.isLocked)) { NewProvidersView() }
        .sheet(isPresented: $app.isConnecting) { ConnectView() }
        // The app switcher and a locked app show the face, never the content.
        .onChange(of: isCovered, initial: true) { _, covered in Curtain.shared.set(covered, app: app) }
        .animation(.smooth, value: app.service == nil)
    }

    private var isCovered: Bool { app.isLocked || (app.locksWithFaceID && phase != .active) }

    private func tabs(_ selection: Binding<AppState.Tab>) -> some View {
        TabView(selection: selection) {
            ChatScreen()
                .tabItem { Label("Chat", systemImage: "bubble.left.fill") }
                .tag(AppState.Tab.chat)
            InboxView()
                .tabItem { Label(t("Inbox", "Posteingang"), systemImage: "tray.fill") }
                .badge(app.inbox?.count ?? 0)
                .tag(AppState.Tab.inbox)
            HomeView()
                .tabItem { Label("Lukas", systemImage: "slider.horizontal.3") }
                .tag(AppState.Tab.lukas)
        }
    }
}

/// A window of its own, so that it also covers open sheets.
@MainActor
final class Curtain {
    static let shared = Curtain()
    private var window: UIWindow?

    func set(_ covered: Bool, app: AppState) {
        guard covered else { window?.isHidden = true; window = nil; return }
        guard window == nil, let scene = UIApplication.shared.connectedScenes.compactMap({ $0 as? UIWindowScene }).first else { return }
        let cover = UIWindow(windowScene: scene)
        cover.windowLevel = .alert + 1
        cover.rootViewController = UIHostingController(rootView: LockView().environment(app).tint(.olive))
        cover.isHidden = false
        window = cover
        // The keyboard belongs to the content behind it.
        scene.windows.forEach { $0.endEditing(true) }
    }
}

struct LockView: View {
    @Environment(AppState.self) private var app
    var body: some View {
        ZStack {
            Color.paper.ignoresSafeArea()
            VStack(spacing: 28) {
                FaceView(expression: .sleepy).frame(width: 116, height: 116)
                if app.isLocked {
                    Button(t("Unlock", "Entsperren")) { Task { await app.unlock() } }.buttonStyle(.lime)
                }
            }
        }
    }
}
