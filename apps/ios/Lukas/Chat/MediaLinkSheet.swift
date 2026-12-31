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
    @State private var format = MediaFormat.mp4
    @State private var player: AVPlayer?
    @State private var output: URL?
    @State private var message: String?
    @State private var work: Task<Void, Never>?
    @State private var attaching = false

    var body: some View {
        NavigationStack {
            List {
                Section {
                    Link(destination: link.url) {
                        Label(link.url.host ?? t("Open source", "Quelle öffnen"), systemImage: "arrow.up.right.square")
                    }
                    Text(link.url.path).font(.caption).foregroundStyle(.secondary)
                    Picker(t("Format", "Format"), selection: $format) {
                        ForEach(MediaFormat.allCases, id: \.self) { item in
                            Text(item == .original ? "Original" : item.rawValue.uppercased()).tag(item)
                        }
                    }.pickerStyle(.segmented).disabled(work != nil).onChange(of: format) { _, _ in reset() }
                } footer: {
                    Text(t("Only your own media or downloads authorized by the source. Your server fetches the link. No model call.",
                           "Nur eigene oder von der Quelle zum Download freigegebene Medien. Dein Server ruft den Link ab. Kein Modellaufruf."))
                }
                if let output, !attaching {
                    if let player { VideoPlayer(player: player).frame(height: format == .mp4 ? 320 : 120) }
                    ShareLink(item: output) {
                        Label(t("Save or share", "Sichern oder teilen"), systemImage: "square.and.arrow.up")
                    }
                    if format == .mp4 {
                        Button(hosted ? t("Attach 4 stills without audio", "4 Einzelbilder ohne Ton anhängen")
                                      : t("Attach video for analysis", "Video zur Analyse anhängen")) {
                            attaching = true
                            work = Task { await attach(output) }
                        }.disabled(work != nil)
                        Text(t("This uploads the attachment. Review your question before sending.",
                               "Der Anhang wird hochgeladen. Prüfe deine Frage vor dem Senden.")).font(.footnote)
                    }
                } else if work != nil {
                    ProgressView(attaching ? t("Attaching", "Wird angehängt") : t("Preparing file", "Datei wird vorbereitet"))
                    if !attaching { Button(t("Cancel", "Abbrechen")) { work?.cancel() } }
                } else {
                    Button(t("I have permission · Fetch file", "Ich darf das · Datei abrufen")) {
                        work = Task { await fetchFile() }
                    }
                }
                if let message { Text(message).foregroundStyle(.secondary) }
            }
            .navigationTitle(t("Video link", "Videolink")).navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .cancellationAction) {
                Button(t("Close", "Schließen")) { dismiss() }.disabled(attaching)
            } }
        }
        .onAppear { if output == nil { format = link.format } }
        .onDisappear { work?.cancel(); reset() }
        .interactiveDismissDisabled(attaching)
    }

    private func reset() {
        player?.pause()
        player = nil
        if let output { try? FileManager.default.removeItem(at: output) }
        output = nil
        message = nil
    }

    private func fetchFile() async {
        defer { work = nil }
        reset()
        do {
            let file = try await service.exportMedia(link, format: format)
            try Task.checkCancellation()
            let path = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString + "-" + file.name)
            try file.data.write(to: path, options: [.atomic, .completeFileProtection])
            output = path
            if format != .original { player = AVPlayer(url: path) }
        } catch {
            if Task.isCancelled { return }
            if case LukasError.server(let status, _) = error, status == 429 {
                message = t("Please try again later.", "Bitte versuche es später erneut.")
            } else {
                message = t("No file retrieved. Check server support, access and file size or open the source.",
                            "Keine Datei erhalten. Prüfe Serverversion, Zugriff und Dateigröße oder öffne die Quelle.")
            }
        }
    }

    private func attach(_ url: URL) async {
        defer { work = nil; attaching = false }
        let draft = chat.draft
        player?.pause()
        do {
            var files = [FileToSend]()
            if hosted {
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
                files = [FileToSend(name: "lukas-media.mp4", mimeType: "video/mp4", data: try Data(contentsOf: url, options: .mappedIfSafe))]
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
            message = t("Could not attach the media. Nothing was sent to the model.", "Anhängen fehlgeschlagen. Es ging nichts an das Modell.")
        }
    }
}
