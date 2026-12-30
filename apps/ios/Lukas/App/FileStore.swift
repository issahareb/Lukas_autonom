// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import LukasKit
import SwiftUI

/// Files of a conversation. They live in a protected temporary folder and go with the next start.
@MainActor
final class FileStore {
    static let shared = FileStore()
    private let pictures = NSCache<NSNumber, UIImage>()
    private let folder = FileManager.default.temporaryDirectory.appending(path: "files", directoryHint: .isDirectory)

    func clear() {
        pictures.removeAllObjects()
        try? FileManager.default.removeItem(at: folder)
    }

    func remember(_ data: Data, for file: ChatFile) async {
        if let picture = await Self.small(data) { pictures.setObject(picture, forKey: file.id as NSNumber) }
    }

    func picture(_ file: ChatFile, from service: any LukasService) async -> UIImage? {
        if let known = pictures.object(forKey: file.id as NSNumber) { return known }
        guard let data = try? await service.content(of: file), let picture = await Self.small(data) else { return nil }
        pictures.setObject(picture, forKey: file.id as NSNumber)
        return picture
    }

    /// The whole file under its own name, for the preview and for sharing.
    func open(_ file: ChatFile, from service: any LukasService) async throws -> URL {
        let place = folder.appending(path: "\(file.id)", directoryHint: .isDirectory)
        // The name comes from outside. Only its last part may become a file name.
        let name = (file.filename as NSString).lastPathComponent.replacingOccurrences(of: ":", with: "-")
        let url = place.appending(path: name.isEmpty || name == "/" || name.hasPrefix(".") ? "file" : name)
        if FileManager.default.fileExists(atPath: url.path(percentEncoded: false)) { return url }
        let data = try await service.content(of: file)
        try FileManager.default.createDirectory(at: place, withIntermediateDirectories: true)
        try data.write(to: url, options: [.atomic, .completeFileProtection])
        return url
    }

    private nonisolated static func small(_ data: Data) async -> UIImage? {
        guard let picture = UIImage(data: data) else { return nil }
        let longest = max(picture.size.width, picture.size.height)
        guard longest > 900 else { return picture }
        let scale = 900 / longest
        return await picture.byPreparingThumbnail(ofSize: CGSize(width: picture.size.width * scale, height: picture.size.height * scale))
    }
}
