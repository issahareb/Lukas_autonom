// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import CoreImage
import ReplayKit

// No network, microphone or app audio. Live mode needs a renewed foreground-app or audio-session lease.
final class SampleHandler: RPBroadcastSampleHandler {
    private let root = FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: "group.digital.hareb.lukas.voice")?.appendingPathComponent("Library/Caches/Question", isDirectory: true)
    private var folder: URL?
    private let context = CIContext(options: [.cacheIntermediates: false])
    private var live = false
    private var finished = false
    private var checkAfter = ContinuousClock.now
    private var until = ContinuousClock.now

    override func broadcastStarted(withSetupInfo setupInfo: [String: NSObject]?) {
        guard let root else { return end() }
        let ticket = root.appendingPathComponent("ticket")
        guard let value = try? String(contentsOf: ticket, encoding: .utf8) else { return end() }
        let parts = value.split(separator: " ")
        guard parts.count == 3, ["still", "live"].contains(String(parts[2])), let id = UUID(uuidString: String(parts[0])),
              let stamp = Double(parts[1]), abs(Date.now.timeIntervalSince1970 - stamp) < 60 else { return end() }
        let session = root.appendingPathComponent(id.uuidString)
        do { try FileManager.default.removeItem(at: ticket) } catch { return end() }
        live = parts[2] == "live"
        folder = session
        until = .now + .seconds(60)
    }

    override func processSampleBuffer(_ sampleBuffer: CMSampleBuffer, with sampleBufferType: RPSampleBufferType) {
        guard !finished, sampleBufferType == .video, let folder, ContinuousClock.now >= checkAfter else { return }
        checkAfter = .now + .milliseconds(live ? 500 : 150)
        guard live || ContinuousClock.now < until, FileManager.default.fileExists(atPath: folder.path) else { return end() }
        let request = folder.appendingPathComponent(live ? "lease" : "request")
        guard FileManager.default.fileExists(atPath: request.path),
              let pixels = CMSampleBufferGetImageBuffer(sampleBuffer) else { return }
        guard let value = try? String(contentsOf: request, encoding: .utf8), let stamp = Double(value),
              abs(Date.now.timeIntervalSince1970 - stamp) < 4 else { return end() }
        let orientation = (CMGetAttachment(sampleBuffer, key: RPVideoSampleOrientationKey as CFString, attachmentModeOut: nil) as? NSNumber)?.int32Value ?? 1
        let image = CIImage(cvPixelBuffer: pixels).oriented(forExifOrientation: orientation)
        let requestDetail = folder.appendingPathComponent("detail")
        var detail = false
        if live, let raw = try? String(contentsOf: requestDetail, encoding: .utf8) {
            try? FileManager.default.removeItem(at: requestDetail)
            if let time = Double(raw) { detail = abs(Date.now.timeIntervalSince1970 - time) < 2 }
        }
        let scale = min(1, (live ? (detail ? 1440 : 864) : 1500) / max(image.extent.width, image.extent.height))
        let small = image.transformed(by: CGAffineTransform(scaleX: scale, y: scale))
        if let frame = context.jpegRepresentation(of: small, colorSpace: CGColorSpaceCreateDeviceRGB(), options: [:]), frame.count < 4_000_000 {
            do {
                if live {
                    var packet = Data("\(Date.now.timeIntervalSince1970)\n".utf8)
                    packet.append(frame)
                    try packet.write(to: folder.appendingPathComponent(detail ? "sharp" : "live"), options: [.atomic, .completeFileProtection])
                    return
                }
                try frame.write(to: folder.appendingPathComponent("frame.jpg"), options: [.atomic, .completeFileProtection])
            } catch { return end() }
        }
        end()
    }

    override func broadcastPaused() { end() }
    override func broadcastFinished() { finished = true; erase() }
    private func erase() {
        if live, let folder { try? FileManager.default.removeItem(at: folder) }
        folder = nil
    }
    private func end() {
        guard !finished else { return }
        finished = true
        erase()
        let de = Locale.preferredLanguages.first?.hasPrefix("de") == true
        finishBroadcastWithError(NSError(domain: "digital.hareb.lukas.VoiceScreen", code: 1,
            userInfo: [NSLocalizedDescriptionKey: de ? "Bildschirmfreigabe beendet." : "Screen sharing ended."]))
    }
}