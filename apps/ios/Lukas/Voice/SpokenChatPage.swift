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
    @State private var waitingSince = Date()
    let chat: ChatModel

    private var title: String {
        switch talk.phase {
        case .ready: t("Talk to Lukas", "Mit Lukas sprechen")
        case .starting: t("Connecting…", "Verbindung wird aufgebaut …")
        case .connectingVideo: t("Waiting for video", "Warte auf Video")
        case .listening: talk.device.checking ?? t("Listening", "Ich höre zu")
        case .review: t("Share this picture?", "Dieses Bild teilen?")
        case .waiting:
            if talk.localReply { t("Review request","Freigabe prüfen") }
            else if talk.live { t("Analysing video","Video wird ausgewertet") }
            else { VoiceWorkView.phase(chat) }
        case .reading: t("Lukas is speaking", "Lukas spricht")
        case .stopped: t("Conversation ended", "Gespräch beendet")
        }
    }

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(spacing: 18) {
                    Image(systemName: "waveform")
                        .font(.system(size: 30, weight: .medium))
                        .foregroundStyle(talk.phase == .listening ? Color.onGlow : .ink)
                        .frame(width: 72, height: 72)
                        .background(talk.phase == .listening ? Color.glow : .sunken, in: .circle)
                        .accessibilityHidden(true)
                    Text(title).font(.title2.weight(.semibold)).multilineTextAlignment(.center).accessibilityIdentifier("spoken-status")
                    if let message = talk.notice { Text(message).foregroundStyle(.secondary) }
                    if !talk.running { setup }
                    if talk.device.review != nil, scene == .active, !app.isLocked {
                        VoiceReviewCard(device:talk.device)
                    } else if !talk.live && !talk.localReply && (talk.phase == .waiting || talk.phase == .reading) {
                        if talk.phase == .waiting {
                            Text(waitingSince,style:.timer).font(.caption).monospacedDigit().foregroundStyle(.secondary)
                        }
                        VoiceWorkView(chat:chat,finished:talk.phase == .reading)
                    }
                    if !talk.running && (chat.turn?.frontier?.isOpen == true || chat.recoveredCard?.isOpen == true || !chat.openApprovals.isEmpty || chat.clarification != nil || chat.handover != nil) {
                        Button(t("Review in chat","Im Chat prüfen")) { dismiss() }.buttonStyle(.bordered)
                    }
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
                        if !talk.localReply || scene == .active && !app.isLocked {
                            Text(talk.answer).multilineTextAlignment(.leading)
                        }
                    }
                    if talk.running {
                        Text(talk.useBackground ? t("Background audio on · up to 5 minutes", "Hintergrundton aktiv · bis zu 5 Minuten") : t("Only while open", "Nur bei geöffneter App"))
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
                if !talk.running && !app.isDemo {
                    ToolbarItem(placement:.primaryAction) {
                        NavigationLink { VoicePreferences() } label: { Label(t("Voice chat settings","Sprachchat-Einstellungen"),systemImage:"gearshape") }
                    }
                }
                ToolbarItem(placement: .cancellationAction) {
                    Button(t("Close", "Schließen")) { talk.stop(); dismiss() }
                }
            }
        }
        .interactiveDismissDisabled(talk.running)
        .onChange(of:talk.phase) { _,phase in if phase == .waiting { waitingSince = Date() } }
        .onChange(of:talk.running,initial:true) { _,running in
            if !running && talk.source == .microphone { talk.useBackground = app.backgroundVoice && !app.locksWithFaceID }
        }
        .onChange(of:app.backgroundVoice) { _,value in
            if !talk.running && talk.source == .microphone { talk.useBackground = value && !app.locksWithFaceID }
        }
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

    private var setup: some View {
        @Bindable var control = talk
        return VStack(spacing: 16) {
            if talk.live {
                Text(t("Your iPhone transcribes speech locally. Compressed video streams to LUKAS Cloud, including notifications and private details in view. For questions about text, one sharper image can be sent automatically. For each spoken question your configured AI service receives recent frames, the question and short conversational context. Your allowance or your own API key covers each question. We keep session usage totals for 30 days. No chat entry or tools. Stop sharing to end.",
                       "Das iPhone erkennt Sprache lokal. Komprimiertes Video geht laufend an LUKAS Cloud, einschließlich sichtbarer Mitteilungen und privater Details. Bei Fragen zu Text kann automatisch ein schärferes Einzelbild übertragen werden. Pro Frage erhält der eingerichtete KI-Dienst aktuelle Bilder, die Frage und kurzen Gesprächskontext. Das nutzt dein Kontingent oder deinen eigenen API-Schlüssel. Verbrauchsdaten der Sitzung bleiben 30 Tage erhalten. Kein Chat-Eintrag, keine Werkzeuge. Beende die Freigabe zum Stoppen."))
            } else {
            Text(t("The iPhone transcribes your voice locally. After a pause, your words are sent as a normal chat message. Chat history, model settings and usage limits apply. Lukas reads each reply aloud and listens again.",
                   "Das iPhone erkennt Sprache lokal. Nach einer Pause gehen deine Worte als normale Nachricht in diesen Chat. Verlauf, Modellwahl und Verbrauchslimits gelten weiter. Lukas liest die Antwort vor und hört danach wieder zu."))
            }
            Picker(t("Source", "Quelle"), selection: Binding(get: { talk.source }, set: { talk.choose($0)
                if !talk.running && $0 == .microphone { talk.useBackground = app.backgroundVoice && !app.locksWithFaceID }
            })) {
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
                Text(t("Microphone and playback stay on for up to five minutes in the background. Others nearby may be heard. Say “stop” while listening to end.",
                       "Mikrofon und Wiedergabe bleiben im Hintergrund bis zu fünf Minuten aktiv. Personen in der Nähe können mitgehört werden. Sage beim Zuhören „Stopp“, um zu beenden.")).font(.footnote)
            }
            Button { talk.start(app, chat: chat) } label: {
                Label(talk.live ? t("Agree and start video", "Zustimmen und Video starten") : t("Agree and start", "Zustimmen und starten"), systemImage: talk.live ? "video.fill" : "mic.fill")
                    .padding(.vertical, 6).frame(maxWidth: .infinity)
            }.buttonStyle(.actionWide).accessibilityIdentifier("spoken-start")
        }
    }
}