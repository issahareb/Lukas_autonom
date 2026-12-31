// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import UIKit
import LukasKit

/// Map the user's normalized selection into a small, square context tile.
/// The result is clipped again locally. The model cannot replace the rest of the photo.
@MainActor
struct GenerativePatch {
    let requestID = UUID()
    let source: Data
    let mask: Data
    let prompt: String
    let offer: LukasCloud.ImageEditOffer
    let tile: CGRect
    let box: CGRect

    static func prepare(_ original: UIImage, selection: CGRect, prompt: String, offer: LukasCloud.ImageEditOffer) -> Self? {
        let bounds = CGRect(origin:.zero,size:original.size)
        let box = selection.applying(CGAffineTransform(scaleX:bounds.width,y:bounds.height)).integral.intersection(bounds)
        guard !box.isEmpty, box.width >= 2, box.height >= 2 else { return nil }
        let side = ceil(max(box.width,box.height) * 1.35)
        let tile = CGRect(x:floor(box.midX-side/2),y:floor(box.midY-side/2),width:side,height:side)
        let size = CGSize(width:384,height:384)
        let canvas = CGRect(origin:.zero,size:size)
        let scale = size.width/side
        func map(_ rect: CGRect) -> CGRect {
            rect.offsetBy(dx:-tile.minX,dy:-tile.minY).applying(CGAffineTransform(scaleX:scale,y:scale))
        }
        let format = UIGraphicsImageRendererFormat()
        format.scale = 1
        format.opaque = false
        format.preferredRange = .standard
        let renderer = UIGraphicsImageRenderer(size:size,format:format)
        let source = renderer.pngData { context in
            UIColor.white.setFill()
            context.fill(canvas)
            original.draw(in:map(bounds))
        }
        let mask = renderer.pngData { context in
            UIColor.black.setFill()
            context.fill(canvas)
            context.cgContext.clear(map(box).integral.intersection(canvas))
        }
        guard source.count <= 700_000, mask.count <= 32_768 else { return nil }
        return Self(source:source,mask:mask,prompt:prompt,offer:offer,tile:tile,box:box)
    }

    func apply(_ data: Data, to original: UIImage) -> Data? {
        guard let patch = UIImage(data:data), patch.size == CGSize(width:1024,height:1024) else { return nil }
        let format = UIGraphicsImageRendererFormat()
        format.scale = 1
        format.preferredRange = .standard
        let result = UIGraphicsImageRenderer(size:original.size,format:format).pngData { context in
            original.draw(at:.zero)
            context.cgContext.clip(to:box)
            patch.draw(in:tile)
        }
        return result.count <= 20*1024*1024 ? result : nil
    }
}
