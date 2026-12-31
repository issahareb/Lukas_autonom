// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import Foundation
import ImageIO
import UniformTypeIdentifiers
import CoreGraphics

/// One upload in flight, no backlog. Re-encode without metadata. Unchanged
/// scenes need only a periodic refresh. No audio or screenshots are saved here.
actor VideoEncoder {
    private var previous: [UInt8] = []
    private var previousSend: ContinuousClock.Instant?

    func encode(_ data: Data) throws -> Data? {
        guard let source = CGImageSourceCreateWithData(data as CFData, nil) else { throw PhoneProblem.picture }
        let options: [CFString:Any] = [kCGImageSourceCreateThumbnailFromImageAlways:true,
            kCGImageSourceCreateThumbnailWithTransform:true, kCGImageSourceThumbnailMaxPixelSize:864]
        guard let frame = CGImageSourceCreateThumbnailAtIndex(source, 0, options as CFDictionary) else { throw PhoneProblem.picture }
        var values = [UInt8](repeating: 0, count: 32*32)
        let drawn = values.withUnsafeMutableBytes { bytes -> Bool in
            guard let context = CGContext(data:bytes.baseAddress, width:32, height:32, bitsPerComponent:8, bytesPerRow:32,
                                          space:CGColorSpaceCreateDeviceGray(), bitmapInfo:CGImageAlphaInfo.none.rawValue) else { return false }
            context.draw(frame, in:CGRect(x:0,y:0,width:32,height:32))
            return true
        }
        if drawn, previous.count == values.count, let previousSend, ContinuousClock.now - previousSend < .seconds(2) {
            var changed = 0
            for index in values.indices where abs(Int(values[index]) - Int(previous[index])) > 9 { changed += 1 }
            if changed < 6 { return nil }
        }
        for quality in [0.58,0.36,0.2] {
            let buffer = NSMutableData()
            guard let sink = CGImageDestinationCreateWithData(buffer, UTType.jpeg.identifier as CFString, 1, nil) else { break }
            CGImageDestinationAddImage(sink, frame, [kCGImageDestinationLossyCompressionQuality:quality] as CFDictionary)
            if CGImageDestinationFinalize(sink), buffer.length <= 96 * 1024 {
                previous = values
                previousSend = .now
                return buffer as Data
            }
        }
        throw PhoneProblem.picture
    }
}
