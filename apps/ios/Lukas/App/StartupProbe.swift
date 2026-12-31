// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import LukasKit
import SwiftUI
import UIKit

/// One bounded trace per process. No screen contents, account data, logging
/// or uploads. The comparison switch is consumed before any head is built.
@MainActor
final class StartupProbe: NSObject {
    static let shared = StartupProbe()
    static let comparisonKey = "compareNextLaunchWithout3DHead"
    private let origin = CACurrentMediaTime()
    let picturesOnly: Bool
    private(set) var trace = StartupTrace()
    private var link: CADisplayLink?
    private var ready: [CheckedContinuation<Void, Never>] = []

    func waitForDisplay() async {
        if trace.ticks > 0 || trace.finished { return }
        await withCheckedContinuation { ready.append($0) }
    }

    private func releaseWaiters() {
        for waiter in ready { waiter.resume() }
        ready.removeAll()
    }

    private override init() {
        let defaults = UserDefaults.standard
        picturesOnly = defaults.bool(forKey: Self.comparisonKey)
        if picturesOnly { defaults.removeObject(forKey: Self.comparisonKey) }
        super.init()
    }

    func mark(_ event: StartupTrace.Event, at instant: Double = CACurrentMediaTime()) {
        trace.mark(event, at: instant - origin)
    }

    func start() {
        guard link == nil, !trace.finished else { return }
        mark(.root)
        let display = CADisplayLink(target: self, selector: #selector(sample))
        link = display
        display.add(to: .main, forMode: .common)
    }

    @objc private func sample() {
        trace.tick(at: CACurrentMediaTime() - origin)
        if !ready.isEmpty { releaseWaiters() }
        if trace.finished { stop() }
    }

    func stop() {
        link?.invalidate()
        link = nil
        trace.finish()
        releaseWaiters()
    }
}

struct StartupReport: View {
    private let probe = StartupProbe.shared
    @AppStorage(StartupProbe.comparisonKey) private var compare = false
    @State private var trace = StartupTrace()

    private func ms(_ value: Double) -> String { "\(Int((value * 1000).rounded())) ms" }

    private func title(_ event: StartupTrace.Event) -> String {
        switch event {
        case .stateReady: t("App state ready", "App-Zustand geladen")
        case .root: t("Root view appeared", "Startansicht geöffnet")
        case .firstTick: t("First display callback", "Erster Bildtakt")
        case .wake: t("Wake-up started", "Aufwachen beginnt")
        case .greeting: t("Greeting in place", "Begrüßung erreicht")
        case .choices: t("Menu transition started", "Wechsel zum Menü")
        case .settled: t("Head in place", "Kopf am Ziel")
        case .load: t("3D loading started", "3D-Laden beginnt")
        case .loaded: t("Model loaded", "Modell geladen")
        case .unavailable: t("Using image fallback", "Ersatzbild aktiv")
        case .build: t("Scene setup started", "Szenenaufbau beginnt")
        case .built: t("Scene assembled", "Szene aufgebaut")
        case .prepared: t("Preparation completed", "Vorbereitung beendet")
        case .firstRender: t("First 3D frame rendered", "Erstes 3D-Bild berechnet")
        case .blending: t("3D handoff started", "3D-Überblendung beginnt")
        case .visible: t("3D head fully visible", "3D-Kopf vollständig sichtbar")
        }
    }

    private var events: [StartupTrace.Event] {
        StartupTrace.Event.allCases.filter { trace.marks[$0] != nil }.sorted {
            (trace.marks[$0] ?? 0) < (trace.marks[$1] ?? 0)
        }
    }

    var body: some View {
        List {
            Section {
                LabeledContent(t("This launch", "Dieser Start"), value: probe.picturesOnly
                               ? t("2D comparison", "2D-Vergleich") : t("Normal", "Normal"))
                if let start = trace.gapStart {
                    LabeledContent(t("Longest gap", "Längste Pause"), value: ms(trace.longestGap))
                        .accessibilityIdentifier("startup-gap")
                    LabeledContent(t("Time window", "Zeitraum"), value: "\(ms(start)) – \(ms(start + trace.longestGap))")
                    LabeledContent(t("Gaps over 50 ms", "Pausen über 50 ms"), value: "\(trace.gapsOver50ms)")
                }
                if !trace.finished { ProgressView(t("Measuring…", "Messung läuft …")) }
            } footer: {
                Text(t("Display callbacks during the first seven seconds or until backgrounding. A gap can indicate a busy main thread. It does not measure GPU output.",
                       "Bildtakte in den ersten sieben Sekunden oder bis zum App-Wechsel. Eine Pause kann auf einen ausgelasteten Hauptthread hinweisen. Die GPU-Ausgabe wird nicht gemessen."))
            }
            Section {
                ForEach(events, id: \.self) { event in
                    if let at = trace.marks[event] { LabeledContent(title(event), value: ms(at)) }
                }
            } header: {
                Text(t("Time since app initialization", "Seit Beginn der App-Initialisierung"))
            }
            Section {
                Toggle(t("Next launch without 3D head", "Nächster Start ohne 3D-Kopf"), isOn: $compare)
                    .accessibilityIdentifier("startup-compare")
            } footer: {
                Text(t("Take a screenshot, close the app fully and open it again. Compare the same screen. The switch resets on launch. Measurements stay in memory on this iPhone.",
                       "Mach einen Screenshot, schließe die App vollständig und öffne sie erneut. Vergleiche dieselbe Ansicht. Der Schalter setzt sich beim Start zurück. Messwerte bleiben im Arbeitsspeicher dieses iPhones."))
            }
        }
        .monospacedDigit()
        .navigationTitle(t("Startup timings", "Startmessung"))
        .navigationBarTitleDisplayMode(.inline)
        .task {
            while !Task.isCancelled {
                trace = probe.trace
                if trace.finished { break }
                try? await Task.sleep(for: .milliseconds(300))
            }
        }
    }
}
