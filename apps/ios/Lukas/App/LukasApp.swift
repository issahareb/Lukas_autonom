// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import AVFoundation
import LukasKit
import SwiftUI
import UserNotifications

@main
struct LukasApp: App {
    @Environment(\.scenePhase) private var phase
    @UIApplicationDelegateAdaptor(PushDelegate.self) private var pushDelegate
    private let app: AppState

    init() {
        let probe = StartupProbe.shared
        app = AppState.shared
        probe.mark(.stateReady)
        ScreenQuestion.removeExpiredData()
        UNUserNotificationCenter.current().delegate = NotificationTaps.shared
        Reminders.registerActions()
    }

    var body: some Scene {
        WindowGroup {
            RootView()
                .environment(app)
                .task(id: phase == .active && !app.isLocked && !app.isSignedOut ? app.account?.id : nil) {
                    guard phase == .active, !app.isLocked, !app.isSignedOut, app.account != nil, let cloud = app.cloud else { return }
                    try? await cloud.appOpened()
                }
                .onChange(of: WidgetStatus.Counts.visible(in: app), initial: true) { _, counts in
                    WidgetStatus.publish(counts)
                }
                .onAppear { StartupProbe.shared.start() }
                .tint(.glowText)
                .onReceive(NotificationCenter.default.publisher(for: AVAudioSession.interruptionNotification)) { _ in
                    AnswerReader.shared.stop()
                }
                .onReceive(NotificationCenter.default.publisher(for: AVAudioSession.routeChangeNotification)) { event in
                    if (event.userInfo?[AVAudioSessionRouteChangeReasonKey] as? NSNumber)?.uintValue == AVAudioSession.RouteChangeReason.oldDeviceUnavailable.rawValue {
                        AnswerReader.shared.stop()
                    }
                }
                .task(id: phase == .active ? app.colour : nil) {
                    guard phase == .active else { return }
                    do { try await Task.sleep(for: .milliseconds(700)) } catch { return }
                    guard !Task.isCancelled else { return }
                    await app.syncIcon()
                }
                .task(id: phase == .active ? app.readyRoutine : nil) {
                    if phase == .active, let tap = app.readyRoutine { await SkillReturn.open(tap) }
                }
                .onOpenURL { app.open($0) }
        }
        .onChange(of: phase) { _, now in
            switch now {
            case .active:
                app.chat?.resume()
                Push.begin()
                Task {
                    await app.unlockOnReturn()
                    await app.refresh()
                    WidgetStatus.publish(WidgetStatus.Counts.visible(in: app))
                }
            case .background:
                StartupProbe.shared.stop()
                app.lockIfNeeded()
                Reminders.plan()
                Push.leave()
            default: break
            }
        }
        .backgroundTask(.appRefresh(Reminders.task)) { await Reminders.check() }
    }
}

struct RootView: View {
    @Environment(AppState.self) private var app
    @Environment(\.scenePhase) private var phase
    @AppStorage("feedback.edge") private var feedbackEdge = true
    /// The welcome is over and Lukas stands at his place in the app.
    @State private var hasLanded = AppState.shared.service != nil

    var body: some View {
        @Bindable var app = app
        ZStack {
            Color.paper.ignoresSafeArea()
            if app.service != nil { Pages().accessibilityHidden(app.isArriving || app.brain.entry != nil || app.voice != nil).transition(.opacity) }
            if app.service == nil || !hasLanded {
                WelcomeStage { app.isArriving = false; withAnimation(.easeOut(duration: 0.25)) { hasLanded = true } }.transition(.opacity)
            }
            WelcomePanel(isOnStage: !hasLanded)
            if let entry = app.brain.entry { BrainPage(entry: entry) }
            if let place = app.voice { VoicePage(origin: place) }
            FingerWatch().frame(width: 0, height: 0)
        }
        .animation(.smooth(duration: 0.5), value: app.service == nil)
        .onChange(of: app.service == nil) { _, isOut in if isOut { hasLanded = false } else if !hasLanded { app.isArriving = true } }
        .background {
            FeedbackAnchor(app: app, visible: phase == .active && hasLanded && !app.isArriving &&
                !app.isLocked && !app.isSignedOut && !app.isConnecting && !app.isMeeting &&
                app.newProviders.isEmpty && app.signIn == nil && !app.feedbackOpen && !app.feedbackPicker, enabled: feedbackEdge)
                .frame(width: 0, height: 0).accessibilityHidden(true)
        }
        .statusBarHidden(app.brain.hidesHead)
        .sheet(isPresented: .constant(!app.newProviders.isEmpty && !app.isLocked)) { NewProvidersView() }
        .sheet(isPresented: Binding(get: { app.isConnecting && app.service != nil }, set: { app.isConnecting = $0 })) {
            // Whoever comes from a link means a server. Everybody else signs in.
            if AppState.hosted != nil && app.pairing == nil && (app.isHosted || app.isDemo) { SignInView() } else { ConnectView() }
        }
        .sheet(isPresented: $app.showsPlans) { PlansView() }
        .sheet(isPresented: Binding(get: { app.isMeeting && hasLanded }, set: { if !$0 { app.isMeeting = false } })) {
            if let cloud = app.cloud { MeetView(cloud: cloud, name: app.account?.name ?? "") { Task { await app.endMeeting() } } }
        }
        .alert(app.farewell ?? "", isPresented: Binding(get: { app.farewell != nil }, set: { if !$0 { app.farewell = nil } })) {}
        // The app switcher and a locked app show the face, never the content.
        .onChange(of: isCovered, initial: true) { _, covered in Curtain.shared.set(covered, app: app) }
    }

    private var isCovered: Bool { app.isLocked || (app.locksWithFaceID && phase != .active) }
}

/// Home, goals and tools lie side by side, so one always sees where one goes. Each page is built on the first
/// visit and keeps its state. The bar belongs to none of them and stays.
struct Pages: View {
    @Environment(AppState.self) private var app
    @Environment(\.scenePhase) private var phase
    @Environment(\.accessibilityReduceMotion) private var still
    @State private var shown = AppState.Tab.chat
    @State private var visited: [AppState.Tab] = [.chat]

    var body: some View {
        @Bindable var app = app
        GeometryReader { space in
            let width = space.size.width + space.safeAreaInsets.leading + space.safeAreaInsets.trailing
            ZStack {
                ForEach(visited, id: \.self) { tab in
                    let away = CGFloat(tab.place - shown.place), isOpen = tab == shown
                    page(tab)
                        // Two tools share one place. There the new one comes up over the old one.
                        .offset(x: still ? 0 : away * width).opacity(isOpen || (away != 0 && !still) ? 1 : 0)
                        .allowsHitTesting(isOpen && !app.showsTools)
                        .accessibilityHidden(!isOpen || app.showsChats || app.showsTools)
                }
            }
            .modifier(BesideChats(width: width))
        }
        .overlay(alignment: .bottom) {
            if !app.showsTools {
                GlassBar().padding(.bottom, 2).accessibilityHidden(app.showsChats)
            }
        }
        // Keep the tool grid in its own presentation. A bar and a menu in the
        // same overlay can share a hit region even though they look separate.
        .sheet(isPresented: $app.showsTools) { ToolMenu() }
        .overlay { ChatSidebar() }
        // The sheet leaves the top of Home visible. Intercept taps there,
        // including taps over the toolbar, without activating anything below.
        .accessibilityHidden(app.showsSuggestions)
        .overlay {
            if app.showsSuggestions {
                Color.black.opacity(0.20).ignoresSafeArea()
                    .contentShape(.rect).onTapGesture { app.showsSuggestions = false }
                    .accessibilityHidden(true).transition(.opacity)
            }
        }
        .animation(still ? nil : .easeInOut(duration: 0.22), value: app.showsSuggestions)
        .background { ChatSwipe(app: app).frame(width: 0, height: 0).accessibilityHidden(true) }
        .onAppear { if !visited.contains(app.tab) { visited.append(app.tab) }; shown = app.tab }
        .onChange(of: app.tab) { _, tab in
            UIApplication.shared.sendAction(#selector(UIResponder.resignFirstResponder), to: nil, from: nil, for: nil)
            // A new page is built beside the open one first. Then both move.
            if !visited.contains(tab) { visited.append(tab) }
            Task { withAnimation(still ? .easeInOut(duration: 0.2) : .smooth(duration: 0.28)) { shown = app.tab } }
        }
        // Where he works and what is new: often while somebody looks at the list or he works, else now and then.
        .task(id: Watch(isActive: phase == .active, isOpen: app.showsChats)) {
            guard phase == .active else { return }
            while !Task.isCancelled {
                await app.conversations?.load()
                try? await Task.sleep(for: .seconds(app.showsChats ? 3 : app.conversations?.isWorking == true ? 8 : 60))
            }
        }
        .onChange(of: app.chat?.isBusy) { Task { await app.conversations?.load() } }
    }

    private struct Watch: Equatable { let isActive: Bool; let isOpen: Bool }

    @ViewBuilder private func page(_ tab: AppState.Tab) -> some View {
        switch tab {
        case .chat: ChatScreen()
        case .goals: if app.isHosted { MemoryView(part: .jobs) } else { GoalsView() }
        case .inbox: InboxView()
        case .memory: MemoryView(part: .facts)
        case .skills:
            // Reopen with fresh skills after edits in the account screen. Never retain
            // another account's list or a review dialog behind the chat.
            if (app.tab == .skills || shown == .skills), let cloud = app.cloud,
               let account = app.account, !account.isLoose {
                NavigationStack {
                    LearnedSkills(cloud: cloud)
                        .navigationBarTitleDisplayMode(.inline)
                        .floatingBottom {}
                }
                .id(account.id)
            }
        case .lukas: HomeView()
        case .settings: SettingsView()
        case .web: ServerPage()
        }
    }
}

/// The page makes a little room for the conversations. Alone, because it moves with every step of the finger.
private struct BesideChats: ViewModifier {
    @Environment(AppState.self) private var app
    @Environment(\.accessibilityReduceMotion) private var still
    let width: CGFloat
    func body(content: Content) -> some View {
        content.offset(x: still ? 0 : width * 0.22 * (app.showsChats ? 1 : app.chatsPull ?? 0))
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
        cover.rootViewController = UIHostingController(rootView: LockView().environment(app).tint(.glowText))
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
                Portrait(expression: .sleepy, size: 148)
                if app.isLocked {
                    Button(t("Unlock", "Entsperren")) { Task { await app.unlock() } }.buttonStyle(.action)
                }
            }
        }
    }
}

private extension WidgetStatus.Counts {
    @MainActor static func visible(in app: AppState) -> Self? {
        guard app.service != nil, !app.isDemo, !app.isSignedOut, !app.isLocked,
              !app.locksWithFaceID else { return nil }
        return Self(
            working: app.chat?.isBusy == true || app.conversations?.isWorking == true,
            unread: app.conversations?.news ?? 0,
            approvals: app.isHosted ? 0 : app.inbox?.openApprovals.count ?? 0,
            updates: app.isHosted ? app.news : max(0, app.waiting - (app.inbox?.openApprovals.count ?? 0))
        )
    }
}
