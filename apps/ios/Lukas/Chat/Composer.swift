// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import LukasKit
import PhotosUI
import SwiftUI
import UniformTypeIdentifiers

/// The floating bar: files, text and one button that sends or stops.
struct Composer: View {
    @Environment(AppState.self) private var app
    @Bindable var chat: ChatModel
    let open: (ChatFile) -> Void
    @State private var picksPhotos = false
    @State private var picksFiles = false
    @State private var takesPhoto = false
    @State private var photos: [PhotosPickerItem] = []
    @State private var tooLarge = false
    @FocusState private var isWriting: Bool

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            if let notice = chat.about { NoticeQuote(subject: notice.betreff) { chat.about = nil } }
            if !chat.pending.isEmpty || chat.isUploading { files }
            HStack(alignment: .bottom, spacing: 6) {
                add
                TextField(t("Message Lukas", "Nachricht an Lukas"), text: $chat.draft, axis: .vertical)
                    .lineLimit(1...7).focused($isWriting).padding(.vertical, 11)
                    .accessibilityIdentifier("message")
                send
            }
        }
        .padding(.horizontal, 7).padding(.vertical, 6).padding(.top, chat.pending.isEmpty && chat.about == nil && !chat.isUploading ? 0 : 6)
        .glassTile(.rect(cornerRadius: 28, style: .continuous))
        .padding(.horizontal, 12)
        .photosPicker(isPresented: $picksPhotos, selection: $photos, maxSelectionCount: free, matching: app.isHosted ? .images : .any(of: [.images, .videos]))
        .fileImporter(isPresented: $picksFiles, allowedContentTypes: [.item], allowsMultipleSelection: true) { take($0) }
        .fullScreenCover(isPresented: $takesPhoto) { CameraView { take($0) }.ignoresSafeArea() }
        .onChange(of: photos) { _, items in if !items.isEmpty { photos = []; take(items) } }
        .alert(t("This file is too large.", "Diese Datei ist zu groß."), isPresented: $tooLarge) {} message: {
            Text(t("Files may have 20 MB, videos 128 MB, five at a time.", "Dateien dürfen 20 MB haben, Videos 128 MB, fünf auf einmal."))
        }
    }

    private var free: Int { max(1, 5 - chat.pending.count) }

    private var add: some View {
        Menu {
            Button { picksPhotos = true } label: { Label(app.isHosted ? t("Photos", "Fotos") : t("Photos and videos", "Fotos und Videos"), systemImage: "photo.on.rectangle") }
            if UIImagePickerController.isSourceTypeAvailable(.camera) {
                Button { takesPhoto = true } label: { Label(t("Camera", "Kamera"), systemImage: "camera") }
            }
            Button { picksFiles = true } label: { Label(t("Files", "Dateien"), systemImage: "doc") }
        } label: {
            Image(systemName: "plus").font(.title3.weight(.medium)).frame(width: 44, height: 44).contentShape(.circle)
        }
        .foregroundStyle(.ink).disabled(chat.isBusy || chat.isUploading || chat.pending.count >= 5)
        .accessibilityLabel(t("Attach a file", "Datei anhängen"))
    }

    private var send: some View {
        Button { if chat.isBusy { chat.stop() } else { isWriting = false; chat.send() } } label: {
            Image(systemName: chat.isBusy ? "stop.fill" : "arrow.up").font(.headline.weight(.bold))
                .foregroundStyle(chat.isBusy ? Color.paper : .onLime).frame(width: 40, height: 40)
                .background(chat.isBusy ? Color.ink : .lime, in: .circle).padding(2)
        }
        .buttonStyle(.plain).disabled(!chat.isBusy && !chat.canSend).opacity(chat.isBusy || chat.canSend ? 1 : 0.4)
        .accessibilityLabel(chat.isBusy ? t("Stop", "Stopp") : t("Send", "Senden")).accessibilityIdentifier("send")
    }

    private var files: some View {
        ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: 10) {
                ForEach(chat.pending) { file in
                    Button { open(file) } label: { FileTile(file: file, service: chat.service, small: true) }
                        .buttonStyle(.plain).accessibilityLabel(file.filename)
                        .overlay(alignment: .topTrailing) {
                            Button { Task { await chat.detach(file) } } label: {
                                Image(systemName: "xmark").font(.caption2.weight(.bold)).foregroundStyle(.paper)
                                    .frame(width: 22, height: 22).background(Color.ink, in: .circle).padding(5).contentShape(.circle)
                            }
                            .buttonStyle(.plain).offset(x: 9, y: -9).accessibilityLabel(t("Remove \(file.filename)", "\(file.filename) entfernen"))
                        }
                }
                if chat.isUploading { ProgressView().frame(width: 64, height: 64).background(Color.sunken, in: .rect(cornerRadius: 14, style: .continuous)) }
            }
            .padding(.top, 9).padding(.horizontal, 6)
        }
    }

    // MARK: Reading what was picked

    private func upload(_ found: [FileToSend]) async {
        let fitting = found.filter { $0.data.count <= ($0.mimeType.hasPrefix("video/") ? 128 : 20) * 1024 * 1024 }
        if fitting.count < found.count || fitting.count > free { tooLarge = true }
        let service = chat.service, before = Set(chat.pending.map(\.id)), sent = Array(fitting.prefix(free))
        await chat.attach(sent)
        // The phone already has the picture. No need to load it again for the small view.
        for (file, original) in zip(chat.pending.filter { !before.contains($0.id) }, sent) where file.isImage && !service.isDemo {
            await FileStore.shared.remember(original.data, for: file)
        }
    }

    private func take(_ items: [PhotosPickerItem]) {
        Task {
            var found: [FileToSend] = []
            for (index, item) in items.enumerated() {
                guard let data = try? await item.loadTransferable(type: Data.self) else { continue }
                let type = item.supportedContentTypes.first { $0.preferredMIMEType != nil } ?? .jpeg
                if Photo.isStill(type), let picture = await Task.detached(operation: { Photo.jpeg(data) }).value {
                    found.append(FileToSend(name: "\(t("Photo", "Foto")) \(index + 1).jpg", mimeType: "image/jpeg", data: picture))
                    continue
                }
                found.append(FileToSend(name: "\(type.conforms(to: .movie) ? "Video" : t("Photo", "Foto")) \(index + 1).\(type.preferredFilenameExtension ?? "jpg")", mimeType: type.preferredMIMEType ?? "image/jpeg", data: data))
            }
            await upload(found)
        }
    }

    private func take(_ picture: UIImage) {
        guard let data = picture.jpegData(compressionQuality: 0.85) else { return }
        Task { await upload([FileToSend(name: t("Photo", "Foto") + ".jpg", mimeType: "image/jpeg", data: data)]) }
    }

    private func take(_ result: Result<[URL], any Error>) {
        guard case .success(let urls) = result else { return }
        Task {
            var found: [FileToSend] = []
            for url in urls {
                let opened = url.startAccessingSecurityScopedResource()
                defer { if opened { url.stopAccessingSecurityScopedResource() } }
                // The size first: a huge file must not land in memory.
                let size = (try? url.resourceValues(forKeys: [.fileSizeKey]))?.fileSize ?? 0
                guard size <= 128 * 1024 * 1024, let data = await Task.detached(operation: { try? Data(contentsOf: url) }).value else { tooLarge = true; continue }
                found.append(FileToSend(name: url.lastPathComponent, mimeType: UTType(filenameExtension: url.pathExtension)?.preferredMIMEType ?? "application/octet-stream", data: data))
            }
            await upload(found)
        }
    }
}

private struct CameraView: UIViewControllerRepresentable {
    let taken: (UIImage) -> Void
    @Environment(\.dismiss) private var dismiss
    func makeCoordinator() -> Coordinator { Coordinator(self) }
    func makeUIViewController(context: Context) -> UIImagePickerController {
        let camera = UIImagePickerController()
        camera.sourceType = .camera
        camera.delegate = context.coordinator
        return camera
    }
    func updateUIViewController(_ controller: UIImagePickerController, context: Context) {}

    @MainActor final class Coordinator: NSObject, UIImagePickerControllerDelegate, UINavigationControllerDelegate {
        private let view: CameraView
        init(_ view: CameraView) { self.view = view }
        func imagePickerController(_ picker: UIImagePickerController, didFinishPickingMediaWithInfo info: [UIImagePickerController.InfoKey: Any]) {
            if let picture = info[.originalImage] as? UIImage { view.taken(picture) }
            view.dismiss()
        }
        func imagePickerControllerDidCancel(_ picker: UIImagePickerController) { view.dismiss() }
    }
}
