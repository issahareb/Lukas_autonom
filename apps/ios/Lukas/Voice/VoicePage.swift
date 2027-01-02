// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import LukasKit
import SwiftUI

/// Talking instead of typing. The window grows out of the button in the text bar and goes back into it.
struct VoicePage: View {
    @Environment(AppState.self) private var app
    @Environment(\.scenePhase) private var scene
    @Environment(\.accessibilityReduceMotion) private var still
    @Environment(\.openURL) private var openURL
    /// The middle of the button, in the window.
    let origin: CGPoint
    @State private var voice: VoiceModel?
    @State private var device = VoiceDevice()
    @State private var localAnswer: String?
    private var utterance: VoiceTranscript.Line? { voice?.transcript.lines.last(where: { $0.isMine }) }
    @State private var line: VoiceLine?
    @State private var openness: CGFloat = 0
    @State private var head = CGRect.zero
    private nonisolated static let room = "voice"

    var body: some View {
        GeometryReader { space in
            let place = space.frame(in: .global).origin
            ZStack {
                Color.paper.ignoresSafeArea()
                RadialGradient(colors: [Color.glow.opacity(0.11), Color.glow.opacity(0)],
                               center: .center, startRadius: 0, endRadius: space.size.width * 0.68)
                    .ignoresSafeArea().allowsHitTesting(false)
                if let voice { VoiceLight(voice: voice, head: head).ignoresSafeArea(edges: .bottom) }
                if let line { VoiceLineHolder(line: line).frame(width: 1, height: 1).opacity(0.02).id(ObjectIdentifier(line)) }
                content(min(space.size.width * 0.66, space.size.height * 0.4, 330))
            }
            .coordinateSpace(name: Self.room)
            .clipShape(Opening(openness: still ? 1 : openness, middle: CGPoint(x: origin.x - place.x, y: origin.y - place.y)))
            .opacity(still ? openness : 1)
        }
        .environment(\.colorScheme, .dark)
        .accessibilityElement(children: .contain).accessibilityAddTraits(.isModal)
        .accessibilityAction(.escape, leave)
        .task {
            withAnimation(.smooth(duration: still ? 0.25 : 0.6)) { openness = 1 }
            begin()
        }
        .task(id:utterance) {
            guard let input=utterance, let chat=app.chat, let current=voice, !app.isDemo else { return }
            localAnswer=nil
            guard device.review == nil else { return }
            device.reset()
            do { try await Task.sleep(for:.milliseconds(950)) } catch { return }
            guard scene == .active, !current.isOver, current === voice, input==utterance else { return }
            let answer=await device.hear(input.text,app:app,chat:chat)
            guard !Task.isCancelled, !current.isOver, current === voice, input==utterance else { return }
            localAnswer=answer
        }
        .onChange(of:app.isLocked) { _,locked in if locked { leave() } }
        .onChange(of:app.isSignedOut) { _,out in if out { leave() } }
        .onChange(of:app.chat.map { ObjectIdentifier($0) }) { _,_ in leave() }
        // Direct audio is foreground-only. Background opt-in starts SpokenChat instead.
        .onChange(of: scene) { _, now in if now == .background { device.reset(); localAnswer=nil; voice?.end() } }
        .onChange(of: voice?.phase) { _, phase in if phase == .ended { close() } }
        .onAppear { UIApplication.shared.isIdleTimerDisabled = true }
        .onDisappear { UIApplication.shared.isIdleTimerDisabled = false; device.reset(); voice?.end() }
        .sensoryFeedback(.impact(weight: .medium), trigger: voice?.phase == .listening) { old, new in !old && new }
    }

    private func content(_ size: CGFloat) -> some View {
        VStack(spacing: 0) {
            Text(title).font(.headline).foregroundStyle(.ink).contentTransition(.opacity).animation(.smooth(duration: 0.3), value: title)
                .padding(.top, 14).accessibilityAddTraits(.isHeader).accessibilityIdentifier("voice-state")
            if app.isDemo { Text(t("Demonstration without sound", "Vorführung ohne Ton")).font(.caption).foregroundStyle(.muted).padding(.top, 3) }
            if let checking=device.checking { Text(checking).font(.subheadline) }
            else if let voice, !voice.isOver, !app.isDemo, device.review == nil, device.response == nil, localAnswer == nil {
                VoiceWorkView(voice:voice).foregroundStyle(.ink).padding(.top,8)
            }
            Spacer(minLength: 8)
            let hasRows = voice?.activity?.rows.isEmpty == false
            let side = device.review != nil ? size * 0.68 : (hasRows && size < 300 ? size * 0.78 : size)
            HeadView(expression: face, thinks: voice?.phase == .connecting, plays: true, voice: voice)
                .frame(width: side, height: side)
                .scaleEffect(still ? 1 : 0.55 + 0.45 * openness)
                .onGeometryChange(for: CGRect.self) { $0.frame(in: .named(Self.room)) } action: { head = $0 }
            Spacer(minLength: 8)
            if device.review != nil, voice?.isOver == false {
                ScrollView { VoiceReviewCard(device:device) }.frame(maxHeight:265)
            } else if let response=device.response ?? localAnswer, scene == .active, !app.isLocked, voice?.isOver == false {
                Text(response).multilineTextAlignment(.center).foregroundStyle(.ink).privacySensitive()
            } else {
                words.frame(maxWidth: .infinity, minHeight: 150, alignment: .bottom)
            }
            controls.padding(.top, 26).padding(.bottom, 14)
        }
        .padding(.horizontal, 26)
    }

    // MARK: Words

    @ViewBuilder private var words: some View {
        if case .failed(let trouble) = voice?.phase {
            VStack(spacing: 14) {
                Text(explanation(trouble)).multilineTextAlignment(.center).foregroundStyle(.ink)
                if trouble == .microphone {
                    Button(t("Open settings", "Einstellungen öffnen")) { if let url = URL(string: UIApplication.openSettingsURLString) { openURL(url) } }.buttonStyle(.action)
                } else {
                    Button(t("Try again", "Nochmal versuchen")) { begin() }.buttonStyle(.action)
                }
            }
            .transition(.opacity)
        } else {
            VStack(spacing: 12) {
                ForEach(voice?.transcript.lines.suffix(2) ?? []) { line in
                    Text(line.text.trimmingCharacters(in: .whitespaces))
                        .font(line.isMine ? .body : .title3.weight(.medium)).foregroundStyle(line.isMine ? Color.voiceOfYours.opacity(0.85) : .ink)
                        .multilineTextAlignment(.center).lineLimit(line.isMine ? 3 : 5).truncationMode(.head)
                        .accessibilityLabel((line.isMine ? t("You: ", "Du: ") : "Lukas: ") + line.text)
                        .transition(.asymmetric(insertion: .opacity.combined(with: .offset(y: 14)), removal: .opacity.combined(with: .offset(y: -14))))
                }
            }
            .animation(.smooth(duration: 0.4), value: voice?.transcript.lines.last?.id)
            .accessibilityElement(children: .contain).accessibilityIdentifier("voice-words")
        }
    }

    private var title: String {
        switch voice?.phase {
        case .listening: voice?.isMuted == true ? t("Your microphone is off", "Dein Mikrofon ist aus") : t("I'm listening", "Ich höre zu")
        case .speaking: t("Lukas is speaking", "Lukas spricht")
        case .failed: t("That didn't work", "Das hat nicht geklappt")
        case .ended: t("See you", "Bis gleich")
        case .connecting, nil: t("Connecting…", "Verbinde …")
        }
    }

    private var face: FaceExpression {
        switch voice?.phase {
        case .speaking, .ended: .happy
        case .failed: .sad
        default: .neutral
        }
    }

    private func explanation(_ trouble: VoiceModel.Trouble) -> String {
        switch trouble {
        case .microphone: t("Lukas may not use the microphone. You can allow it in the settings of your iPhone.", "Lukas darf das Mikrofon nicht benutzen. In den Einstellungen deines iPhones kannst du es erlauben.")
        case .lost: t("The connection broke off.", "Die Verbindung ist abgerissen.")
        case .slow: t("The voice service does not answer.", "Der Sprachdienst antwortet nicht.")
        case .refused(let reason):
            [reason, t("For talking, your server needs an OpenAI key.", "Zum Sprechen braucht dein Server einen OpenAI-Schlüssel.")].compactMap { $0 }.joined(separator: "\n\n")
        }
    }

    // MARK: Buttons

    private var controls: some View {
        HStack(spacing: 24) {
            round(voice?.isMuted == true ? "mic.slash.fill" : "mic.fill", voice?.isMuted == true ? t("Microphone on", "Mikrofon einschalten") : t("Microphone off", "Mikrofon ausschalten"),
                  filled: voice?.isMuted == true) { voice?.isMuted.toggle() }
                .disabled(voice?.isOver != false).opacity(voice?.isOver != false ? 0.4 : 1).accessibilityIdentifier("mute")
            round("xmark", t("End the conversation", "Gespräch beenden"), filled: true, leave).accessibilityIdentifier("end-voice")
        }
        .padding(8).background(Color.card, in: .capsule)
    }

    private func round(_ symbol: String, _ name: String, filled: Bool, _ action: @escaping () -> Void) -> some View {
        Button(action: action) {
            Image(systemName: symbol).font(.title3.weight(.semibold)).contentTransition(.symbolEffect(.replace))
                .foregroundStyle(filled ? Color.onAction : .ink).frame(width: 64, height: 64)
                .background(filled ? Color.action : .white.opacity(0.12), in: .circle).contentShape(.circle)
        }
        .buttonStyle(.plain).accessibilityLabel(name)
    }

    // MARK: From the first ring to the way back

    private func begin() {
        device.reset()
        localAnswer=nil
        guard let service = app.service else { return close() }
        let wire: any VoiceWire
        if service.isDemo { wire = DemoVoice(language: AppLanguage.code) } else { let line = VoiceLine(); self.line = line; wire = line }
        let voice = VoiceModel(service: service, wire: wire)
        withAnimation(.smooth(duration: 0.3)) { self.voice = voice }
        voice.start()
    }

    private func leave() {
        voice?.end()
        close()
    }

    private func close() {
        device.reset()
        localAnswer=nil
        guard openness == 1 else { return }
        withAnimation(.smooth(duration: still ? 0.25 : 0.5)) { openness = 0 } completion: {
            app.voice = nil
            // He may have asked for something or set something up meanwhile.
            Task { await app.refresh() }
        }
    }
}

/// A round opening that grows from one place over the whole screen.
private struct Opening: Shape {
    var openness: CGFloat
    let middle: CGPoint
    var animatableData: CGFloat { get { openness } set { openness = newValue } }
    func path(in rect: CGRect) -> Path {
        // Far enough for the corners and what lies beyond the safe area.
        let far = hypot(max(middle.x, rect.width - middle.x), max(middle.y, rect.height - middle.y) + 120) + 40
        let radius = max(0, 20 + (far - 20) * openness)
        return Path(ellipseIn: CGRect(x: middle.x - radius, y: middle.y - radius, width: radius * 2, height: radius * 2))
    }
}
