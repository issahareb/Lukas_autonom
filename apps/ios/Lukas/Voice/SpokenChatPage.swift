// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import AVFoundation
import LukasKit
import SwiftUI

struct SpokenChatPage: View {
    @Environment(AppState.self) private var app
    @Environment(\.dismiss) private var dismiss
    @Environment(\.scenePhase) private var scene
    @State private var talk = SpokenChat()
    let chat: ChatModel

    private var title: String {
        switch talk.phase {
        case .ready: t("Talk to Lukas", "Mit Lukas sprechen")
        case .starting: t("Connecting…", "Verbindung wird aufgebaut …")
        case .connectingVideo: t("Waiting for video", "Warte auf Video")
        case .listening: t("Listening", "Ich höre zu")
        case .review: t("Share this picture?", "Dieses Bild teilen?")
        case .waiting: t("Waiting for Lukas", "Lukas arbeitet")
        case .reading: t("Lukas is speaking", "Lukas spricht")
        case .stopped: t("Conversation ended", "Gespräch beendet")
        }
    }

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(spacing: 18) {
                    Image(systemName: talk.phase == .listening ? "waveform.circle.fill" : "waveform.circle")
                        .font(.system(size: 66)).foregroundStyle(.tint).accessibilityHidden(true)
                    Text(title).font(.title2.bold()).accessibilityIdentifier("spoken-status")
                    if let message = talk.notice { Text(message).foregroundStyle(.secondary) }
                    if !talk.running { setup }
                    if talk.source == .screen && (talk.live ? talk.phase == .connectingVideo : talk.phase == .listening) {
                        if talk.live {
                            Text(t("Start the iOS broadcast below. Stop from the system recording indicator or here.", "Starte unten die iOS-Übertragung. Beende sie über die Aufnahmeanzeige von iOS oder hier."))
                        } else { Text(t("Tap the broadcast button. Switch to the screen you need, ask a question and return here to review the captured image.",
                               "Tippe unten auf die Übertragung. Wechsle zur gewünschten Ansicht, stelle deine Frage und kehre zur Bildvorschau zurück.")) }
                        VoiceBroadcastButton().frame(width: 56, height: 56)
                            .background(.white, in: Circle()).environment(\.colorScheme, .light)
                    }
                    if talk.transmitting {
                        Label(talk.source == .screen ? t("Live · Screen","Live · Bildschirm") : t("Live · Camera","Live · Kamera"),
                              systemImage:"record.circle.fill").foregroundStyle(.red).font(.headline)
                        Button(t("Stop sharing and end","Freigabe und Gespräch beenden"), role:.destructive) { talk.stop() }
                    }
                    if let data = talk.picture, let image = UIImage(data: data), scene == .active, !app.isLocked {
                        Image(uiImage: image).resizable().scaledToFit().frame(maxHeight: 340).clipShape(RoundedRectangle(cornerRadius: 16))
                            .accessibilityLabel(t("Picture for the next question", "Bild für die nächste Frage"))
                    }
                    if !talk.question.isEmpty { Text(talk.question).font(.body).foregroundStyle(.secondary) }
                    if talk.phase == .review && talk.picture != nil {
                        Text(t("Check for private details. The picture and question will be saved in the chat.",
                               "Achte auf private Details. Bild und Frage werden im Chat gespeichert.")).font(.footnote)
                        Button(t("Send picture and question", "Bild und Frage senden")) { talk.approve() }
                            .buttonStyle(.borderedProminent).disabled(talk.reviewApproved)
                            .accessibilityIdentifier("spoken-approve-picture")
                        Button(t("Discard and end", "Verwerfen und beenden"), role: .destructive) { talk.stop() }
                    }
                    if talk.phase == .reading {
                        Button(t("Skip and listen", "Überspringen und zuhören")) { talk.interruptReading() }.buttonStyle(.bordered)
                        Text(talk.answer).multilineTextAlignment(.leading)
                    }
                    if talk.running {
                        Text(talk.useBackground ? durationLabel : t("Only while open", "Nur bei geöffneter App"))
                            .font(.footnote).foregroundStyle(.secondary)
                    }
                }
                .multilineTextAlignment(.center).padding(20)
            }
            .safeAreaInset(edge: .bottom) {
                if talk.running {
                    Button(role: .destructive) { talk.stop(); dismiss() } label: {
                        Label(t("End conversation", "Gespräch beenden"), systemImage: "phone.down.fill")
                            .frame(maxWidth: .infinity).padding(.vertical, 8)
                    }.buttonStyle(.borderedProminent).tint(.red).padding().accessibilityIdentifier("spoken-end")
                }
            }
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button(t("Close", "Schließen")) { talk.stop(); dismiss() }
                }
            }
        }
        .interactiveDismissDisabled(talk.running)
        .onChange(of: scene) { _, value in talk.scene(value, app: app) }
        .onChange(of: app.isLocked) { _, locked in if locked { talk.stop(); dismiss() } }
        .onChange(of: app.chat.map { ObjectIdentifier($0) }) { _, _ in talk.stop(); dismiss() }
        .onChange(of: app.isSignedOut) { _, signedOut in if signedOut { talk.stop(); dismiss() } }
        .onChange(of: app.newProviders.isEmpty) { _, empty in if !empty { talk.stop(); dismiss() } }
        .onReceive(NotificationCenter.default.publisher(for: AVAudioSession.interruptionNotification)) { _ in
            if talk.running { talk.stop(t("Audio interrupted", "Audio unterbrochen")) }
        }
        .onReceive(NotificationCenter.default.publisher(for: AVAudioSession.routeChangeNotification)) { event in
            if (event.userInfo?[AVAudioSessionRouteChangeReasonKey] as? NSNumber)?.uintValue == AVAudioSession.RouteChangeReason.oldDeviceUnavailable.rawValue, talk.running {
                talk.stop(t("Audio device disconnected", "Audiogerät getrennt"))
            }
        }
        .onDisappear { talk.stop() }
    }

    private var durationLabel: String {
        if talk.backgroundMinutes == 0 { return t("Background · while talking","Hintergrund · solange wir sprechen") }
        return t("Background · up to ","Hintergrund · bis zu ") + String(talk.backgroundMinutes) + " min"
    }

    private var setup: some View {
        @Bindable var control = talk
        return VStack(spacing: 16) {
            if talk.live {
                Text(t("Your iPhone transcribes speech locally. Compressed video streams to LUKAS Cloud, including notifications and private details in view. For each spoken question your configured AI service receives recent frames, the question and short conversational context. Usage counts towards your allowance or your own API bill. No chat entry or tools. Stop sharing to end.",
                       "Das iPhone erkennt Sprache lokal. Komprimiertes Video geht laufend an LUKAS Cloud, einschließlich sichtbarer Mitteilungen und privater Details. Pro Frage erhält der eingerichtete KI-Dienst aktuelle Bilder, die Frage und kurzen Gesprächskontext. Das nutzt dein Kontingent oder deinen eigenen API-Schlüssel. Kein Chat-Eintrag, keine Werkzeuge. Beende die Freigabe zum Stoppen."))
            } else {
            Text(t("The iPhone transcribes your voice locally. After a pause, your words are sent as a normal chat message. Chat history, model settings and usage limits apply. Lukas reads each reply aloud and listens again.",
                   "Das iPhone erkennt Sprache lokal. Nach einer Pause gehen deine Worte als normale Nachricht in diesen Chat. Verlauf, Modellwahl und Verbrauchslimits gelten weiter. Lukas liest die Antwort vor und hört danach wieder zu."))
            }
            Picker(t("Source", "Quelle"), selection: Binding(get: { talk.source }, set: { talk.choose($0) })) {
                Text(t("Voice", "Sprache")).tag(SpokenChat.Source.microphone)
                Text(t("Camera", "Kamera")).tag(SpokenChat.Source.camera)
                if !app.locksWithFaceID { Text(t("Screen", "Bildschirm")).tag(SpokenChat.Source.screen) }
            }.pickerStyle(.segmented)
            if talk.source != .microphone {
                if app.cloud != nil && app.account != nil && app.account?.guest == nil {
                    Toggle(t("Stream live video", "Livevideo übertragen"), isOn:$control.live).multilineTextAlignment(.leading)
                }
                if !talk.live { Text(t("One picture for the first question. You review it before upload. Then audio only.",
                       "Ein Bild für die erste Frage. Du prüfst es vor dem Hochladen. Danach geht es nur mit Sprache weiter.")).font(.callout) }
            }
            if app.locksWithFaceID {
                Text(t("App lock ends the session when you leave.", "Die App-Sperre beendet das Gespräch beim Wechsel.")).font(.footnote)
            } else if talk.source != .camera {
                Toggle(t("Continue when switching apps or locking the screen", "Bei App-Wechsel oder gesperrtem iPhone weiterreden"), isOn: $control.useBackground)
                    .disabled(talk.source == .screen).multilineTextAlignment(.leading)
            }
            if talk.useBackground {
                Picker(t("Background duration","Dauer im Hintergrund"), selection: $control.backgroundMinutes) {
                    Text("5 min").tag(5)
                    Text("15 min").tag(15)
                    Text("30 min").tag(30)
                    Text(t("While talking","Solange wir sprechen")).tag(0)
                }
                Text(t("Microphone and playback remain active. People nearby may be heard. Say “stop” while listening. After 30 seconds without speech the session ends.",
                       "Mikrofon und Wiedergabe bleiben aktiv. Personen in der Nähe können mitgehört werden. Sage beim Zuhören „Stopp“. Nach 30 Sekunden ohne Sprache endet die Sitzung.")).font(.footnote)
            }
            Button { talk.start(app, chat: chat) } label: {
                Label(talk.live ? t("Agree and start video", "Zustimmen und Video starten") : t("Agree and start", "Zustimmen und starten"), systemImage: talk.live ? "video.fill" : "mic.fill")
                    .padding(.vertical, 6).frame(maxWidth: .infinity)
            }.buttonStyle(.borderedProminent).accessibilityIdentifier("spoken-start")
        }
    }
}