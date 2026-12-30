// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import ImageIO
import UIKit
import UniformTypeIdentifiers

/// Photos from the library leave the phone as a plain JPEG: a model can read it, it is small, and
/// it no longer says where and when it was taken.
enum Photo {
    /// More than any of the models looks at, and enough for the small print of a receipt.
    static let longestSide = 3072

    static func jpeg(_ data: Data) -> Data? {
        let options: [CFString: Any] = [
            kCGImageSourceCreateThumbnailFromImageAlways: true, kCGImageSourceCreateThumbnailWithTransform: true, kCGImageSourceThumbnailMaxPixelSize: longestSide,
        ]
        guard let source = CGImageSourceCreateWithData(data as CFData, nil), let picture = CGImageSourceCreateThumbnailAtIndex(source, 0, options as CFDictionary) else { return nil }
        // A new picture from the pixels alone. Nothing of the original file comes along.
        return UIImage(cgImage: picture).jpegData(compressionQuality: 0.82)
    }

    /// A moving picture would stand still as a JPEG. Everything else is a photo or a screenshot.
    static func isStill(_ type: UTType) -> Bool { type.conforms(to: .image) && !type.conforms(to: .gif) }
}
