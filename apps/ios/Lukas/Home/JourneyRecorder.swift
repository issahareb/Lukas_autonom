// SPDX-FileCopyrightText: 2027 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import SwiftUI
import UIKit
import LukasKit

// One explicit grant, one scene lifetime. No snapshots, view introspection,
// keyboard locations, user strings, screen pixels or audio leave the device.
@MainActor @Observable
final class JourneyRecorder {
    static let shared = JourneyRecorder()
    private(set) var active = false
    private(set) var replay = false
    private(set) var starting = false
    var notice: String?
    @ObservationIgnored private var generation = UUID()
    @ObservationIgnored private var current: Stream?
    @ObservationIgnored private var indicator: RecordingWindow?
    @ObservationIgnored private var timer: Task<Void,Never>?
    @ObservationIgnored private let markers = NSHashTable<JourneyMarker>.weakObjects()
    @ObservationIgnored private var lastBoxes: [[Int]] = []
    @ObservationIgnored private var lastScreen = ""
    @ObservationIgnored private var lastTick = 0

    @MainActor private final class Stream {
        let cloud: LukasCloud
        let account, id: UUID
        let clock = ContinuousClock.now
        var offset = 0
        var buffer: [LukasCloud.JourneyEvent] = []
        var sending = false
        var ms: Int {
            let time = clock.duration(to: .now).components
            return Int(time.seconds) * 1000 + Int(time.attoseconds / 1_000_000_000_000_000)
        }
        init(_ cloud: LukasCloud, _ account: UUID, _ id: UUID) {
            self.cloud = cloud
            self.account = account
            self.id = id
        }
        func flush() {
            guard !sending, !buffer.isEmpty else { return }
            sending = true
            Task {
                defer { sending = false }
                while !buffer.isEmpty {
                    let batch = Array(buffer.prefix(64))
                    do {
                        do { try await cloud.sendJourney(id, offset: offset, samples: batch) }
                        catch {
                            try await Task.sleep(for: .seconds(1))
                            try await cloud.sendJourney(id, offset: offset, samples: batch)
                        }
                        buffer.removeFirst(batch.count)
                        offset += batch.count
                    } catch {
                        JourneyRecorder.shared.failed(self)
                        return
                    }
                }
            }
        }
    }

    private func matches(_ s: Stream) -> Bool {
        let app = AppState.shared
        return s.cloud === app.cloud && s.account == app.account?.id && !app.isSignedOut && !app.isLocked
    }
    func begin(_ cloud: LukasCloud, account: UUID, replay requested: Bool) async {
        guard !active, !starting else { return }
        let ticket = UUID()
        generation = ticket
        starting = true
        notice = nil
        defer { if generation == ticket { starting = false } }
        do {
            let build = Int(Bundle.main.object(forInfoDictionaryKey: "CFBundleVersion") as? String ?? "") ?? 0
            let id = try await cloud.beginJourney(replay: requested, build: build)
            let stream = Stream(cloud, account, id)
            guard generation == ticket, matches(stream), !Task.isCancelled,
                  let scene = UIApplication.shared.connectedScenes.compactMap({$0 as? UIWindowScene})
                    .first(where: { $0.activationState == .foregroundActive && $0.windows.contains(where: { $0.isKeyWindow }) })
            else { return }
            let banner = RecordingWindow(windowScene: scene)
            banner.present(replay: requested)
            indicator = banner
            current = stream
            active = true
            replay = requested
            lastScreen = ""
            lastBoxes = []
            lastTick = 0
            record("open")
            stream.flush()
            timer = Task { [weak self] in
                while !Task.isCancelled {
                    do { try await Task.sleep(for: .milliseconds(500)) } catch { return }
                    self?.sample()
                }
            }
        } catch {
            if generation == ticket { notice = t("Could not start recording.", "Aufzeichnung konnte nicht starten.") }
        }
    }

    func register(_ marker: JourneyMarker) { markers.add(marker) }
    private func failed(_ stream: Stream) {
        guard current === stream else { return }
        stop(discard: true)
        notice = t("Recording stopped. Transfer incomplete.", "Aufzeichnung gestoppt. Übertragung unvollständig.")
    }
    func stop(background: Bool = false, discard: Bool = false) {
        generation = UUID()
        starting = false
        timer?.cancel()
        timer = nil
        indicator?.isHidden = true
        indicator = nil
        let stream = current
        current = nil
        active = false
        replay = false
        if let stream, !discard {
            stream.buffer.append(.init(ms: stream.ms, screen: lastScreen.isEmpty ? "private" : lastScreen,
                                       kind: background ? "background" : "end"))
            stream.flush()
        }
        lastBoxes = []
    }
    private func screen() -> String {
        let app = AppState.shared
        if app.isConnecting || app.isLocked || !app.newProviders.isEmpty { return "private" }
        if app.isMeeting { return "setup" }
        if app.showsPlans { return "plans" }
        if app.voice != nil { return "voice" }
        if app.showsTools { return "tools" }
        if app.showsChats { return "chats" }
        if app.brain.entry != nil { return "memory" }
        if indicator?.windowScene?.windows.first(where: { $0.isKeyWindow })?.rootViewController?.presentedViewController != nil { return "private" }
        switch app.tab {
        case .chat: return app.chat?.showsBento == true ? "home" : "chat"
        case .goals: return "goals"
        case .skills: return "skills"
        case .memory: return "memory"
        case .settings: return "settings"
        case .inbox: return "inbox"
        case .lukas: return "lukas"
        case .web: return "web"
        }
    }
    private var running: Stream? {
        guard let s = current, matches(s), let indicator, !indicator.isHidden,
              indicator.windowScene?.activationState == .foregroundActive else { return nil }
        return s
    }
    func record(_ kind: String) {
        guard let s = running else { return }
        let name = screen()
        if name != lastScreen {
            lastScreen = name
            lastBoxes = []
            if kind != "open" { s.buffer.append(.init(ms: s.ms, screen: name, kind: "screen")) }
        }
        if !["screen","layout"].contains(kind) { s.buffer.append(.init(ms: s.ms, screen: name, kind: kind)) }
        if s.buffer.count >= 40 { s.flush() }
    }
    private func sample() {
        guard let s = current else { return }
        guard matches(s), s.ms < 86_390_000, s.buffer.count < 512 else { stop(background: true); return }
        guard running != nil else { return }
        record("screen")
        if replay && (lastScreen == "home" || lastScreen == "chat") {
            let boxes = markers.allObjects.compactMap { $0.box(in: indicator?.windowScene) }
                .sorted { $0.lexicographicallyPrecedes($1) }
            let visible = Array(boxes.prefix(16))
            if visible != lastBoxes {
                lastBoxes = visible
                s.buffer.append(.init(ms: s.ms, screen: lastScreen, kind: "layout", boxes: visible))
            }
        }
        if s.ms - lastTick >= 10_000 {
            lastTick = s.ms
            record("tick")
            s.flush()
        }
    }
    func tap(_ touch: UITouch) {
        guard replay, let s = running, let window = touch.window, window.isKeyWindow,
              window.windowScene === indicator?.windowScene, window.bounds.width > 0, window.bounds.height > 0 else { return }
        let name = screen()
        guard name == "home" || name == "chat" else { return }
        let point = touch.location(in: window)
        // No unmarked content, text input, keyboards or overlay controls.
        guard markers.allObjects.contains(where: {
            $0.window === window && $0.kind <= 2 && $0.box(in: window.windowScene) != nil &&
            $0.convert($0.bounds, to: window).contains(point)
        }) else { return }
        record("screen")
        let x = min(11,max(0,Int(12 * point.x / window.bounds.width)))
        let y = min(23,max(0,Int(24 * point.y / window.bounds.height)))
        s.buffer.append(.init(ms: s.ms, screen: name, kind: "tap", x: x, y: y))
    }
}

// A separate non-key window keeps Stop reachable even over presented sheets.
@MainActor private final class RecordingWindow: UIWindow {
    private let button = UIButton(type: .system)
    func present(replay: Bool) {
        let root = UIViewController()
        root.view.backgroundColor = .clear
        rootViewController = root
        backgroundColor = .clear
        windowLevel = .alert + 1
        var config = UIButton.Configuration.filled()
        config.baseBackgroundColor = .systemRed
        config.baseForegroundColor = .white
        config.cornerStyle = .capsule
        config.image = UIImage(systemName: "stop.circle.fill")
        config.imagePadding = 5
        config.title = replay ? t("Stop replay", "Replay stoppen") : t("Stop analysis", "Analyse stoppen")
        button.configuration = config
        button.addAction(UIAction { _ in JourneyRecorder.shared.stop() }, for: .touchUpInside)
        root.view.addSubview(button)
        button.translatesAutoresizingMaskIntoConstraints = false
        NSLayoutConstraint.activate([
            button.topAnchor.constraint(equalTo: root.view.safeAreaLayoutGuide.topAnchor, constant: 2),
            button.centerXAnchor.constraint(equalTo: root.view.centerXAnchor),
            button.heightAnchor.constraint(greaterThanOrEqualToConstant: 36)
        ])
        isHidden = false
    }
    override func hitTest(_ point: CGPoint, with event: UIEvent?) -> UIView? {
        button.hitTest(button.convert(point, from: self), with: event)
    }
}

final class JourneyMarker: UIView {
    var kind = 0
    override func didMoveToWindow() {
        super.didMoveToWindow()
        if window != nil { JourneyRecorder.shared.register(self) }
    }
    func box(in scene: UIWindowScene?) -> [Int]? {
        guard let window, window.isKeyWindow, window.windowScene === scene else { return nil }
        var ancestor: UIView? = self
        while let node = ancestor {
            if node.isHidden || node.alpha < 0.01 { return nil }
            ancestor = node.superview
        }
        let frame = convert(bounds, to: window).intersection(window.bounds)
        guard !frame.isNull, frame.width > 1, frame.height > 1 else { return nil }
        let dx = window.bounds.width / 100, dy = window.bounds.height / 100
        let x = max(0,Int(frame.minX / dx)), y = max(0,Int(frame.minY / dy))
        let w = min(100-x,Int(frame.width / dx)), h = min(100-y,Int(frame.height / dy))
        return w > 0 && h > 0 ? [kind,x,y,w,h] : nil
    }
}
private struct GeometryOnly: UIViewRepresentable {
    let kind: Int
    func makeUIView(context: Context) -> JourneyMarker {
        let marker = JourneyMarker()
        marker.kind = kind
        marker.isUserInteractionEnabled = false
        return marker
    }
    func updateUIView(_ uiView: JourneyMarker, context: Context) { uiView.kind = kind }
}
extension View {
    @ViewBuilder func replayBox(_ kind: Int) -> some View {
        self.background {
            if JourneyRecorder.shared.replay {
                GeometryOnly(kind: kind).allowsHitTesting(false).accessibilityHidden(true)
            }
        }
    }
}

struct JourneyConsent: View {
    @Environment(AppState.self) private var app
    let cloud: LukasCloud
    let account: UUID
    @State private var includeReplay = false
    @State private var delete = false
    @State private var deleting = false
    private var recorder: JourneyRecorder { .shared }
    var body: some View {
        Form {
            Section {
                NavigationLink(t("Product comparisons", "App-Vergleiche")) { StudySettings(cloud:cloud) }
            }
            Section(t("Service metrics", "Betriebskennzahlen")) {
                Text(t("For up to 90 days the service keeps request timings, model choices, retries and error counts linked to your account and the messages. Deleting a chat removes its turn metrics. This is separate from sharing a session.",
                       "Der Dienst speichert bis zu 90 Tage lang Antwortzeiten, Modellwahl, Versuche und Fehlerzahlen mit Bezug zu Konto und Nachrichten. Das Löschen eines Chats entfernt seine Anfragemessungen. Diese Daten sind von der Sitzungsfreigabe getrennt.")).font(.footnote)
            }
            Section(t("One voluntary session", "Eine freiwillige Sitzung")) {
                Text(t("Hareb Digital can see your account, app build, screens, chat and purchase steps and timings for 30 days. No chat text, audio, pictures or keyboard input. This has no effect on your plan.",
                       "Hareb Digital sieht 30 Tage lang dein Konto, die App-Version, besuchte Bereiche, Chat- und Kaufschritte sowie Zeitabstände. Keine Chattexte, Bilder, Tastatureingaben oder Tonaufnahmen. Dein Tarif bleibt gleich."))
                Text(t("Stops when you tap the red button, lock the app or leave it. Starting again requires your consent.",
                       "Die rote Taste, die App-Sperre oder der Wechsel in den Hintergrund beendet die Aufzeichnung. Ein neuer Start braucht deine Zustimmung."))
                if recorder.active {
                    Button(t("Stop sharing", "Aufzeichnung stoppen"), role: .destructive) { recorder.stop() }
                } else {
                    Toggle(t("Also share a masked replay", "Zusätzlich maskiertes Replay teilen"), isOn: $includeReplay)
                    Text(t("Replay adds the layout of marked home and chat elements and rough taps on selected controls. The operator can play it back. No screenshot is taken.",
                           "Das Replay ergänzt die Anordnung markierter Elemente in Startseite und Chat sowie grobe Tippbereiche ausgewählter Bedienelemente. Der Betreiber kann den Ablauf abspielen. Es entstehen keine Screenshots.")).font(.footnote)
                    Button(includeReplay ? t("Allow and start replay", "Replay erlauben und starten") :
                           t("Allow and start event analysis", "Ereignisanalyse erlauben und starten")) {
                        let requested = includeReplay
                        includeReplay = false
                        Task { await recorder.begin(cloud, account: account, replay: requested) }
                    }.disabled(recorder.starting || deleting)
                }
                if let notice = recorder.notice { Text(notice).foregroundStyle(.secondary) }
            }
            Section {
                Button(t("Delete my shared sessions", "Meine geteilten Sitzungen löschen"), role: .destructive) {
                    delete = true
                }.disabled(deleting || recorder.starting)
            } footer: {
                Text(t("This erases your voluntary events and replays across devices. Operational metrics, ratings, chats and billing are separate.",
                       "Entfernt freiwillig geteilte Ereignisse und Replays auf allen Geräten. Betriebskennzahlen, Bewertungen, Chats und Abrechnung bleiben getrennt."))
            }
        }
        .navigationTitle(t("Share usage", "Nutzung teilen"))
        .confirmationDialog(t("Delete all shared sessions?", "Alle geteilten Sitzungen löschen?"), isPresented: $delete) {
            Button(t("Delete", "Löschen"), role: .destructive) {
                recorder.stop(discard: true)
                deleting = true
                Task {
                    defer { deleting = false }
                    do {
                        try await cloud.eraseJourneys()
                        if app.cloud === cloud { recorder.notice = t("Deleted.", "Gelöscht.") }
                    } catch { if app.cloud === cloud { recorder.notice = t("Could not delete. Try again.", "Löschen fehlgeschlagen. Bitte erneut versuchen.") } }
                }
            }
        }
    }
}
