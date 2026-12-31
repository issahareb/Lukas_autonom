// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import LukasKit
import SwiftUI

/// The first minute with Lukas, on one stage: he wakes up, introduces himself, watches while somebody signs in
/// and goes ahead into the app. Head and light stay the same all the way and only change place and size.
struct WelcomeStage: View {
    @Environment(AppState.self) private var app
    @Environment(\.accessibilityReduceMotion) private var still
    /// He stands at his place in the app. The stage can go.
    let landed: () -> Void

    private enum Act { case asleep, hello, choices, watching, arriving, landing }
    @State private var scene = Act.asleep
    @State private var headSlot = CGRect.zero
    private enum Space: Hashable, Sendable { case stage }
    @State private var presentsTimings = false
    @State private var canShowModel = false
    @State private var choicesHeight: CGFloat = 330
    @State private var bubblesOut = false
    @State private var wave = 0
    /// Only the first time since the app was opened. Whoever signs out does not wait for it again.
    @MainActor private static var hasIntroduced = false

    var body: some View {
        GeometryReader { space in
            let edges = space.safeAreaInsets
            let size = CGSize(width: space.size.width + edges.leading + edges.trailing, height: space.size.height + edges.top + edges.bottom)
            let floor = edges
            ZStack(alignment: .topLeading) {
                Color.paper.opacity(scene == .landing ? 0 : 1)
                light(size)
                // Measure in place during the greeting, before the head moves.
                // Neither the scroll content nor the slot is inserted mid-flight.
                if scene == .hello || scene == .choices {
                    hero(size, floor)
                        .zIndex(1) // The scene has transparent margins above the title.
                        .opacity(scene == .choices ? 1 : 0)
                        .allowsHitTesting(scene == .choices)
                        .accessibilityHidden(scene != .choices || app.service != nil)
                }
                greeting(size)
                let head = place(size, floor)
                Waves(count: wave).frame(width: 10, height: 10).position(head.middle)
                Bubbles(size: head.size, isOut: bubblesOut, isFront: false).position(head.middle)
                HeadView(expression: expression, plays: true, onStage: true, canShowModel: canShowModel)
                    // Drawn once in its largest size, so growing and shrinking costs nothing.
                    .frame(width: Self.largest(size), height: Self.largest(size)).scaleEffect(head.size / Self.largest(size)).position(head.middle)
                    .opacity(head.isVisible ? 1 : 0)
                Bubbles(size: head.size, isOut: bubblesOut, isFront: true).position(head.middle)
                if app.service == nil && (scene == .hello || scene == .choices) {
                    lowerEnd(size, floor)
                        .offset(y: scene == .choices || still ? 0 : choicesHeight)
                        .opacity(scene == .choices ? 1 : 0)
                        .allowsHitTesting(scene == .choices)
                        .accessibilityHidden(scene != .choices)
                }
                // A tap skips the greeting. On the whole stage it would turn every decoration into a nameless button for VoiceOver.
                if scene == .hello { Color.clear.contentShape(.rect).onTapGesture { show(.choices) }.accessibilityHidden(true) }
            }
            .frame(width: size.width, height: size.height).coordinateSpace(name: Space.stage).ignoresSafeArea()
        }
        .ignoresSafeArea(.keyboard)
        .foregroundStyle(.onStage)
        // The app is already behind it when he goes there.
        .allowsHitTesting(app.service == nil || app.isMeeting)
        .sheet(isPresented: $presentsTimings) {
            NavigationStack {
                StartupReport().toolbar {
                    ToolbarItem(placement: .confirmationAction) {
                        Button(t("Done", "Fertig")) { presentsTimings = false }
                    }
                }
            }
        }
        .task { await introduce() }
        .onChange(of: watches) { _, watches in
            guard app.service == nil else { return }
            if watches { show(.watching) } else if scene == .watching { show(.choices) }
        }
        .task(id: isOutside) { if !isOutside { await arrive() } }
        .sensoryFeedback(.impact(weight: .light), trigger: wave)
    }

    /// Not signed in yet, or still getting to know each other.
    private var isOutside: Bool { app.service == nil || app.isMeeting }
    private var watches: Bool { app.isConnecting || app.signIn != nil }

    // MARK: The way

    private func show(_ next: Act) {
        guard next != scene else { return }
        let probe = StartupProbe.shared
        if next == .hello { probe.mark(.wake) }
        if next == .choices { probe.mark(.choices) }
        let motion: Animation = still ? .easeInOut(duration: 0.3)
            : next == .landing ? .spring(duration: 0.85, bounce: 0.12) : .easeInOut(duration: 0.65)
        withAnimation(motion, completionCriteria: .removed) {
            scene = next
        } completion: {
            guard scene == next else { return }
            if next == .hello { probe.mark(.greeting) }
            if next == .choices { probe.mark(.settled) }
            if next == .choices || next == .watching { canShowModel = true }
        }
        withAnimation(still ? nil : .spring(duration: 0.9, bounce: 0.3).delay(next == .choices ? 0.25 : 0)) { bubblesOut = next == .choices }
    }

    private func introduce() async {
        guard scene == .asleep, app.service == nil else { return }
        if Self.hasIntroduced || still {
            scene = watches ? .watching : .choices
            bubblesOut = !watches
            canShowModel = true
            return
        }
        Self.hasIntroduced = true
        await StartupProbe.shared.waitForDisplay()
        guard !Task.isCancelled, scene == .asleep, app.service == nil else { return }
        if watches { show(.watching); return }
        show(.hello)
        wave += 1
        try? await Task.sleep(for: .seconds(2.5))
        if !Task.isCancelled, scene == .hello { show(watches ? .watching : .choices) }
    }

    private func arrive() async {
        guard !still else { landed(); return }
        show(.arriving)
        try? await Task.sleep(for: .seconds(0.45))
        wave += 1
        try? await Task.sleep(for: .seconds(0.95))
        guard app.service != nil else { return }
        show(.landing)
        try? await Task.sleep(for: .seconds(0.95))
        landed()
    }

    private var expression: FaceExpression {
        switch scene {
        case .asleep: .sleepy
        case .hello, .choices, .landing: .happy
        case .watching: app.welcomeFace ?? .curious
        case .arriving: .delighted
        }
    }

    // MARK: Head and light

    private func place(_ size: CGSize, _ edges: EdgeInsets) -> (middle: CGPoint, size: CGFloat, isVisible: Bool) {
        let large = Self.largest(size)
        switch scene {
        case .asleep: return (CGPoint(x: size.width / 2, y: size.height * 0.47), large * 0.86, true)
        case .hello: return (CGPoint(x: size.width / 2, y: WelcomePlacement.greeting(height: size.height)), large, true)
        case .choices:
            let target = WelcomePlacement.choice(height: size.height, largest: large, slot: headSlot)
            return (CGPoint(x: size.width / 2, y: target.y), target.size, true)
        case .watching:
            // Above the open panel.
            let room = Self.watching(size.height) - edges.top
            return (CGPoint(x: size.width / 2, y: edges.top + room * 0.5), min(room * 0.94, 190), true)
        case .arriving: return (CGPoint(x: size.width / 2, y: size.height * 0.4), large, true)
        case .landing:
            guard let place = app.portraitFrame else { return (CGPoint(x: size.width / 2, y: size.height * 0.34), 60, false) }
            // The head stands in its circle like in Portrait.
            return (CGPoint(x: place.midX, y: place.midY + place.width * 0.04), place.width * 0.72, true)
        }
    }

    private static func largest(_ size: CGSize) -> CGFloat { min(size.width * 0.76, 320, size.height * 0.4) }

    /// How much of the screen stays his while a panel is open. Small phones need the room for the keyboard.
    static func watching(_ whole: CGFloat) -> CGFloat { whole * (whole < 700 ? 0.22 : 0.27) }

    private func light(_ size: CGSize) -> some View {
        let whole = CGRect(origin: .zero, size: size).insetBy(dx: -40, dy: -40)
        let (area, radius): (CGRect, CGFloat) = switch scene {
        case .asleep, .hello, .arriving: (whole, 60)
        case .choices: (CGRect(x: 0, y: -80, width: size.width, height: max(200, size.height - choicesHeight) + 80), 44)
        case .watching: (CGRect(x: 0, y: -80, width: size.width, height: Self.watching(size.height) + 140), 44)
        case .landing: (app.portraitFrame ?? CGRect(x: size.width / 2 - 1, y: size.height * 0.34, width: 2, height: 2), (app.portraitFrame?.width ?? 2) / 2)
        }
        return LivingLight(isCalm: scene == .landing)
            .clipShape(.rect(cornerRadius: radius, style: .continuous))
            .frame(width: area.width, height: area.height).position(x: area.midX, y: area.midY)
    }

    // MARK: Words

    private func greeting(_ size: CGSize) -> some View {
        ZStack {
            words(t("Hello.", "Hallo."), t("I'm Lukas.", "Ich bin Lukas."), isShown: scene == .hello)
            words(t("Nice to have you here.", "Schön, dass du da bist."), app.account?.name.split(separator: " ").first.map { "\($0)." }, isShown: scene == .arriving)
        }
        .frame(width: size.width).position(x: size.width / 2, y: size.height * 0.4 + Self.largest(size) * 0.5 + 62)
    }

    private func words(_ first: String, _ second: String?, isShown: Bool) -> some View {
        VStack(spacing: 2) {
            Text(first).blurIn(isShown, delay: 0.25)
            if let second { Text(second).blurIn(isShown, delay: 0.75) }
        }
        .font(.system(.largeTitle, weight: .black)).multilineTextAlignment(.center).padding(.horizontal, 24)
        .accessibilityHidden(!isShown || app.service != nil)
    }

    private func hero(_ size: CGSize, _ edges: EdgeInsets) -> some View {
        VStack(spacing: 0) {
            // His place. The head itself is drawn by the stage, so that it can move on from here.
            Color.clear.frame(maxWidth: 260, maxHeight: 260).aspectRatio(1, contentMode: .fit)
                .onGeometryChange(for: CGRect.self) { $0.frame(in: .named(Space.stage)) } action: { slot in
                    if scene == .choices && !still {
                        withAnimation(.easeInOut(duration: 0.35)) { headSlot = slot }
                    } else { headSlot = slot }
                }
                .layoutPriority(-1).allowsHitTesting(false)
            Text("L.U.K.A.S.").font(.system(.largeTitle, weight: .black)).accessibilityLabel("Lukas").padding(.top, 8)
                .contentShape(Rectangle())
                .onLongPressGesture { presentsTimings = true }
                .accessibilityIdentifier("startup-title")
                .accessibilityAction(named: Text(t("Startup timings", "Startmessung"))) { presentsTimings = true }
            Text(isHosted ? t("Your personal assistant. He writes, calculates, plans, looks things up and remembers what matters to you.",
                              "Dein persönlicher Assistent. Er schreibt, rechnet, plant, schlägt nach und merkt sich, was dir wichtig ist.")
                          : t("Your own assistant on your own server. Chat with it, decide what it may do, and stop it at any time.",
                              "Dein eigener Assistent auf deinem eigenen Server. Schreib mit ihm, entscheide, was er darf, und halte ihn jederzeit an."))
                .multilineTextAlignment(.center).padding(.top, 8).minimumScaleFactor(0.7)
        }
        .padding(.horizontal, 30).padding(.top, edges.top + 14).padding(.bottom, 26)
        .frame(width: size.width, height: max(200, size.height - choicesHeight))
    }

    // MARK: Choices

    private var isHosted: Bool { AppState.hosted != nil }

    private func lowerEnd(_ size: CGSize, _ edges: EdgeInsets) -> some View {
        VStack(spacing: 0) {
            Spacer(minLength: 0)
            ScrollView {
                choices.padding(.bottom, edges.bottom)
                    .onGeometryChange(for: CGFloat.self) { $0.size.height } action: { choicesHeight = min($0, size.height * 0.62) }
            }
            .scrollBounceBehavior(.basedOnSize).frame(height: choicesHeight)
        }
        .frame(width: size.width, height: size.height).foregroundStyle(.ink)
    }

    @ViewBuilder private var choices: some View {
        if isHosted {
            VStack(spacing: 10) {
                SignInChoices(takesGuests: app.takesGuests)
                if app.offer?.signIn.invite == true {
                    Button { app.signIn = .init(step: .invite) } label: { small(t("I have an invitation", "Ich habe eine Einladung")) }
                        .buttonStyle(.plain).foregroundStyle(.glowText).accessibilityIdentifier("invitation")
                }
                HStack(spacing: 6) {
                    if !app.takesGuests { Button { app.startDemo() } label: { small(t("Look around first", "Erst umsehen")) }.accessibilityIdentifier("demo") }
                    Button { app.isConnecting = true } label: { small(t("My own server", "Eigener Server")) }.accessibilityIdentifier("connect")
                    Link(destination: Links.privacy) { small(t("Privacy", "Datenschutz")) }
                }
                .buttonStyle(.plain).foregroundStyle(.glowText)
            }
            .padding(.horizontal, 24).padding(.top, 24).padding(.bottom, 6)
        } else { ownServer }
    }

    private var ownServer: some View {
        VStack(spacing: 12) {
            Button(t("Connect my Lukas", "Meinen Lukas verbinden")) { app.isConnecting = true }
                .buttonStyle(.actionWide).accessibilityIdentifier("connect")
            Button(t("Look around first", "Erst umsehen")) { app.startDemo() }
                .buttonStyle(.quietWide).accessibilityIdentifier("demo")
            Text(t("The demo works without a server. Its data is invented.", "Die Demo läuft ohne Server. Ihre Daten sind erfunden."))
                .font(.footnote).foregroundStyle(.muted).multilineTextAlignment(.center).padding(.top, 2)
            HStack(spacing: 6) {
                Link(destination: Links.setup) { small(t("Set up a server", "Server einrichten")) }
                Link(destination: Links.privacy) { small(t("Privacy", "Datenschutz")) }
            }
        }
        .padding(.horizontal, 24).padding(.top, 26).padding(.bottom, 6)
    }

    /// Small text, but large enough to hit.
    private func small(_ text: String) -> some View {
        Text(text).font(.footnote.weight(.medium)).padding(.horizontal, 10).frame(minHeight: 44).contentShape(.rect)
    }
}

/// His light, wandering slowly.
private struct LivingLight: View {
    let isCalm: Bool
    @Environment(\.accessibilityReduceMotion) private var still

    var body: some View {
        if #available(iOS 18, *) {
            #if targetEnvironment(simulator)
            mesh(0)
            #else
            TimelineView(.animation(minimumInterval: 1 / 30, paused: isCalm || still)) { mesh($0.date.timeIntervalSinceReferenceDate) }
            #endif
        } else { Color.stage }
    }

    @available(iOS 18, *) private func mesh(_ time: TimeInterval) -> some View {
        func sway(_ speed: Double, _ phase: Double) -> Float { Float(sin(time * speed + phase)) }
        let bright = Color.stageBright, deep = Color.stageDeep
        let top: Float = 0.5 + 0.12 * sway(0.5, 0), left: Float = 0.5 + 0.12 * sway(0.4, 1), right: Float = 0.5 + 0.12 * sway(0.5, 4)
        let bottom: Float = 0.5 + 0.14 * sway(0.35, 5), x: Float = 0.5 + 0.2 * sway(0.6, 2), y: Float = 0.45 + 0.16 * sway(0.45, 3)
        let points: [SIMD2<Float>] = [
            SIMD2(0, 0), SIMD2(top, 0), SIMD2(1, 0),
            SIMD2(0, left), SIMD2(x, y), SIMD2(1, right),
            SIMD2(0, 1), SIMD2(bottom, 1), SIMD2(1, 1),
        ]
        return MeshGradient(width: 3, height: 3, points: points, colors: [.stage, bright, .stage, deep, .stage, bright, .stage, deep, .stage])
        // In its small circle it has exactly the colour it has in the app.
        .overlay(Color.stage.opacity(isCalm ? 1 : 0))
    }
}

/// What he can do floats around his head. The far half passes behind it.
private struct Bubbles: View {
    let size: CGFloat
    let isOut: Bool
    let isFront: Bool
    @Environment(\.accessibilityReduceMotion) private var still
    private static let symbols = ["envelope.fill", "calendar", "globe", "photo.fill", "brain.fill", "checkmark"]

    var body: some View {
        Group {
            #if targetEnvironment(simulator)
            ring(2.2)
            #else
            TimelineView(.animation(minimumInterval: 1 / 60, paused: !isOut || still)) { ring(still ? 2.2 : $0.date.timeIntervalSinceReferenceDate) }
            #endif
        }
        .frame(width: size, height: size).allowsHitTesting(false).accessibilityHidden(true)
    }

    private func ring(_ time: TimeInterval) -> some View {
        ZStack {
            ForEach(Array(Self.symbols.enumerated()), id: \.offset) { number, symbol in
                let angle: Double = time * 0.32 + Double(number) / Double(Self.symbols.count) * 2 * Double.pi
                if (sin(angle) >= 0) == isFront { bubble(symbol, angle: angle, sway: sin(time * 0.9 + Double(number) * 1.7)) }
            }
        }
    }

    private func bubble(_ symbol: String, angle: Double, sway: Double) -> some View {
        let near = CGFloat(sin(angle)), side = CGFloat(cos(angle))
        let x: CGFloat = side * size * 0.63
        // The near half passes below his chin and never in front of his face.
        let depth: CGFloat = near > 0 ? 0.42 : 0.15
        let y: CGFloat = near * size * depth - size * 0.02 + CGFloat(sway) * size * 0.025
        let surface = Color.white.opacity(0.62 + 0.2 * Double(near))
        let sign = Text(Image(systemName: symbol)).font(.system(size: size * 0.078, weight: .semibold)).foregroundStyle(Color.onGlow)
        // Drawn, because an image is read out by its name even where it is only decoration.
        return Canvas { context, area in context.draw(sign, at: CGPoint(x: area.width / 2, y: area.height / 2)) }
            .frame(width: size * 0.19, height: size * 0.19).background(surface, in: .circle)
            .overlay { Circle().strokeBorder(.white.opacity(0.9), lineWidth: 1) }
            .shadow(color: .black.opacity(0.1), radius: 8, y: 5)
            .scaleEffect(isOut ? 0.78 + 0.3 * near : 0.05).opacity(isOut ? 0.81 + 0.19 * Double(near) : 0)
            .offset(x: isOut ? x : 0, y: isOut ? y : 0)
    }
}

/// Rings that run outwards from him, one set for each time the number grows.
private struct Waves: View {
    let count: Int
    var body: some View {
        ZStack {
            ForEach(0..<3) { number in
                Color.clear
                    .keyframeAnimator(initialValue: 0.0, trigger: count) { _, share in
                        Circle().stroke(.white, lineWidth: 3 + 9 * share).frame(width: 180 + 850 * share, height: 180 + 850 * share)
                            .opacity(share == 0 || share == 1 ? 0 : (1 - share) * 0.6)
                    } keyframes: { _ in
                        KeyframeTrack {
                            LinearKeyframe(0.0, duration: 0.01 + Double(number) * 0.18)
                            CubicKeyframe(1.0, duration: 1.3)
                        }
                    }
            }
        }
        .allowsHitTesting(false).accessibilityHidden(true)
    }
}

private extension View {
    func blurIn(_ isShown: Bool, delay: Double) -> some View {
        opacity(isShown ? 1 : 0).blur(radius: isShown ? 0 : 12).offset(y: isShown ? 0 : 16)
            .animation(.smooth(duration: isShown ? 0.7 : 0.25).delay(isShown ? delay : 0), value: isShown)
    }
}

/// Address, code, consent and the first questions open over the lower part of the stage. Lukas stays visible above, also with the keyboard.
struct WelcomePanel: View {
    @Environment(AppState.self) private var app
    @Environment(\.accessibilityReduceMotion) private var still
    let isOnStage: Bool
    private static let corners = UnevenRoundedRectangle(topLeadingRadius: 36, topTrailingRadius: 36, style: .continuous)

    var body: some View {
        GeometryReader { space in
            // The keyboard counts as a safe area here, so the sum stays the height of the screen.
            let whole = space.size.height + space.safeAreaInsets.top + space.safeAreaInsets.bottom
            ZStack {
                if app.service == nil {
                    if app.isConnecting { panel { ConnectView { app.isConnecting = false } } }
                    else if let start = app.signIn { panel { AccountSheet(step: start.step) { app.signIn = nil } }.id(start.id) }
                } else if app.isMeeting, isOnStage, let cloud = app.cloud {
                    panel { MeetView(cloud: cloud, name: app.account?.name ?? "") { Task { await app.endMeeting() } } }
                }
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity)
            .padding(.top, max(0, WelcomeStage.watching(whole) - space.safeAreaInsets.top))
        }
        .animation(still ? .easeInOut(duration: 0.25) : .spring(duration: 0.6, bounce: 0.14), value: app.isConnecting || app.signIn != nil || app.isMeeting)
    }

    private func panel(@ViewBuilder _ content: () -> some View) -> some View {
        content()
            .mask { Self.corners.ignoresSafeArea(edges: .bottom) }
            .background { Self.corners.fill(Color.paper).ignoresSafeArea(edges: .bottom).shadow(color: .black.opacity(0.12), radius: 24, y: -6) }
            .transition(still ? .opacity : .move(edge: .bottom).combined(with: .opacity))
            .accessibilityAddTraits(.isModal)
    }
}

enum Links {
    static let setup = URL(string: "https://github.com/issahareb/Lukas_autonom#readme")!
    static let source = URL(string: "https://github.com/issahareb/Lukas_autonom")!
    static let privacy = URL(string: "https://hareb.digital/lukas-app/datenschutz")!
    /// Apple's standard terms for apps. The App Store asks for them beside every subscription.
    static let terms = URL(string: "https://www.apple.com/legal/internet-services/itunes/dev/stdeula/")!
    static let support = URL(string: "https://hareb.digital/lukas-app")!
    static let mail = "kontakt@hareb.digital"
}
