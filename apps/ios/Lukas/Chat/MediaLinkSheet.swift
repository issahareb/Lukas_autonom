// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
@preconcurrency import AVFoundation
import AVKit
import LukasKit
import SwiftUI
import UIKit

struct MediaLinkSheet: View {
    let link: MediaLink
    let service: HTTPLukas
    let chat: ChatModel
    let hosted: Bool
    @Environment(\.dismiss) private var dismiss
    @State private var message: String?
    @State private var work: Task<Void, Never>?

    var body: some View {
        NavigationStack {
            List {
                Section {
                    Link(destination: link.url) {
                        Label(t("Watch at the source", "Bei der Quelle ansehen"), systemImage: "play.rectangle")
                    }
                    Text((link.url.host ?? "") + link.url.path).font(.caption).foregroundStyle(.secondary)
                }
                Section {
                    if work != nil {
                        ProgressView(t("Lukas gets the video", "Lukas holt das Video"))
                        Button(t("Cancel", "Abbrechen")) { work?.cancel() }
                    } else {
                        Button(t("I have permission · Let Lukas watch it", "Ich darf das · Lukas ansehen lassen")) {
                            message = nil
                            work = Task { await show() }
                        }.accessibilityIdentifier("media-watch")
                    }
                    if let message { Text(message).foregroundStyle(.secondary) }
                } footer: {
                    Text(hosted
                         ? t("Only your own videos or ones the source allows you to use. Lukas sees four stills without sound. Nothing is saved on your iPhone.",
                             "Nur eigene Videos oder solche, die die Quelle dafür freigibt. Lukas sieht vier Einzelbilder ohne Ton. Auf deinem iPhone wird nichts gesichert.")
                         : t("Only your own videos or ones the source allows you to use. The video is attached to this conversation. Nothing is saved on your iPhone.",
                             "Nur eigene Videos oder solche, die die Quelle dafür freigibt. Das Video wird an dieses Gespräch angehängt. Auf deinem iPhone wird nichts gesichert."))
                }
            }
            .navigationTitle(t("Video link", "Videolink")).navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .cancellationAction) { Button(t("Close", "Schließen")) { dismiss() } } }
        }
        .onDisappear { work?.cancel() }
    }

    private func show() async {
        defer { work = nil }
        do {
            let file = try await service.video(of: link)
            try Task.checkCancellation()
            await attach(file)
        } catch {
            if Task.isCancelled { return }
            if case LukasError.server(let status, _) = error, status == 429 {
                message = t("Please try again later.", "Bitte versuche es später erneut.")
            } else {
                message = t("Lukas could not get the video. Watch it at the source instead.",
                            "Lukas konnte das Video nicht holen. Sieh es dir bei der Quelle an.")
            }
        }
    }

    private func attach(_ video: FileToSend) async {
        let draft = chat.draft
        do {
            var files = [FileToSend]()
            if hosted {
                // Only for as long as the stills are taken.
                let url = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString + ".mp4")
                defer { try? FileManager.default.removeItem(at: url) }
                try video.data.write(to: url, options: [.atomic, .completeFileProtection])
                let asset = AVURLAsset(url: url)
                let duration = try await asset.load(.duration).seconds
                guard duration.isFinite, duration > 0 else { throw LukasError.notLukas }
                let generator = AVAssetImageGenerator(asset: asset)
                generator.appliesPreferredTrackTransform = true
                generator.maximumSize = CGSize(width: 960, height: 960)
                for i in 0..<4 {
                    try Task.checkCancellation()
                    let time = CMTime(seconds: duration * (Double(i) + 0.5) / 4, preferredTimescale: 600)
                    let frame = try await generator.image(at: time)
                    guard let jpeg = UIImage(cgImage: frame.image).jpegData(compressionQuality: 0.78) else { throw LukasError.notLukas }
                    files.append(FileToSend(name: "frame-\(i + 1).jpg", mimeType: "image/jpeg", data: jpeg))
                }
            } else {
                files = [video]
            }
            try Task.checkCancellation()
            guard !chat.isBusy, !chat.isUploading, chat.pending.isEmpty, draft == chat.draft else { throw LukasError.notLukas }
            await chat.attach(files)
            guard chat.pending.count == files.count else { throw LukasError.notLukas }
            if chat.draft == draft {
                let question = draft.replacingOccurrences(of: link.url.absoluteString, with: "").trimmingCharacters(in: .whitespacesAndNewlines)
                chat.draft = !question.isEmpty ? question : hosted
                    ? t("Describe these four video frames. No audio is included.", "Beschreibe diese vier Videobilder. Es ist kein Ton enthalten.")
                    : t("What happens in this video?", "Was passiert in diesem Video?")
            }
            dismiss()
        } catch {
            if Task.isCancelled { return }
            message = t("Could not attach the media. Nothing was sent to the model.", "Anhängen fehlgeschlagen. Es ging nichts an das Modell.")
        }
    }
}

/// Plays a video that came from a link. There is no way to keep it from here.
struct LinkedVideoView: View {
    let url: URL
    @Environment(\.dismiss) private var dismiss
    @State private var player: AVPlayer?

    var body: some View {
        NavigationStack {
            VideoPlayer(player: player).background(.black)
                .navigationTitle("Video").navigationBarTitleDisplayMode(.inline)
                .toolbar { ToolbarItem(placement: .cancellationAction) { Button(t("Close", "Schließen")) { dismiss() } } }
        }
        .onAppear { if player == nil { player = AVPlayer(url: url) } }
        .onDisappear { player?.pause() }
    }
}
