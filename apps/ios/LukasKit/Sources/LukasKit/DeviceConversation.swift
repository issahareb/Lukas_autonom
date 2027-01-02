// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import Foundation
#if canImport(ImageIO) && canImport(UniformTypeIdentifiers)
import CoreGraphics
import ImageIO
import UniformTypeIdentifiers
#endif

public struct DeviceLine: Sendable {
    public let user: Bool
    public let text: String

    public init(user: Bool, text: String) {
        self.user = user
        self.text = text
    }
}

/// One in-memory transcript for the normal chat screen before Lukas sign-in.
/// Only ChatPlanTurn can produce a reply. This service owns no credentials.
public actor DeviceConversation: LukasService {
    public nonisolated let isDemo = false
    private var thread: ConversationDetail
    private var nextID: Int
    private struct Photo {
        var file: ChatFile
        let jpeg: Data
    }
    private var pending: Photo?
    private var lastPhoto: Photo?
    private static let unavailable = LukasError.server(status: 409, message: nil)
    private static let invalidPhoto = LukasError.server(status: 422, message: nil)

    public init(history: [DeviceLine], title: String) {
        let now = Date.now
        let messages = history.enumerated().map { index, line in
            Message(id: index + 1, conversationId: 1, role: line.user ? .user : .assistant, content: line.text, createdAt: now)
        }
        thread = ConversationDetail(id: 1, title: title, createdAt: now, messages: messages)
        nextID = messages.count + 1
    }

    @discardableResult
    public func append(user: Bool, text: String) -> Int {
        let id = nextID
        nextID += 1
        thread.messages.append(Message(id: id, conversationId: 1, role: user ? .user : .assistant, content: text, createdAt: .now))
        if user, var photo = pending {
            photo.file.messageId = id
            lastPhoto = photo
            pending = nil
        }
        return id
    }

    public func clear() {
        thread.messages.removeAll()
        pending = nil
        lastPhoto = nil
    }

    private var summary: Conversation {
        Conversation(id: 1, title: thread.title, createdAt: thread.createdAt, updatedAt: thread.messages.last?.createdAt)
    }

    public func conversations() -> [Conversation] { [summary] }
    public func createConversation(title: String) -> Conversation { summary }
    public func conversation(_ id: Int) throws -> ConversationDetail {
        guard id == 1 else { throw Self.unavailable }
        return thread
    }
    public func deleteConversation(_ id: Int) throws {
        guard id == 1 else { throw Self.unavailable }
        clear()
    }
    public nonisolated func send(_ message: OutgoingMessage, to conversation: Int) -> AsyncThrowingStream<ChatEvent, any Error> {
        AsyncThrowingStream { $0.finish(throwing: Self.unavailable) }
    }

    /// Resolve the exact selection before appending the user line. Never
    /// reuse a previous turn's photo, even if its preview is still visible.
    public func photo(_ ids: [Int]) throws -> Data? {
        guard !ids.isEmpty else { return nil }
        guard let pending, ids == [pending.file.id] else { throw Self.invalidPhoto }
        return pending.jpeg
    }

    public func attachments(conversation: Int) throws -> [ChatFile] {
        guard conversation == 1 else { throw Self.unavailable }
        return [lastPhoto?.file, pending?.file].compactMap { $0 }
    }

    public func upload(_ files: [FileToSend], to conversation: Int) throws -> [ChatFile] {
        guard conversation == 1, pending == nil, files.count == 1, let file = files.first,
              file.mimeType.hasPrefix("image/"), file.data.count <= 20 * 1024 * 1024 else { throw Self.invalidPhoto }
        let jpeg = try Self.jpeg(file)
        try Task.checkCancellation()
        // FileStore keys previews by ID across services. Keep local IDs out
        // of the positive server namespace and distinct between sessions.
        let row = ChatFile(id: Int.random(in: Int.min ... -1), filename: "Photo.jpg", mimeType: "image/jpeg",
                           sizeBytes: jpeg.count, kind: "image", url: "", createdAt: .now)
        pending = Photo(file: row, jpeg: jpeg)
        return [row]
    }

    public func removeAttachment(_ id: Int) throws {
        guard pending?.file.id == id else { throw Self.invalidPhoto }
        pending = nil
    }

    public func content(of attachment: ChatFile) throws -> Data {
        if let pending, pending.file.id == attachment.id { return pending.jpeg }
        if let lastPhoto, lastPhoto.file.id == attachment.id { return lastPhoto.jpeg }
        throw Self.invalidPhoto
    }

    private static func jpeg(_ file: FileToSend) throws -> Data {
        #if canImport(ImageIO) && canImport(UniformTypeIdentifiers)
        guard let source = CGImageSourceCreateWithData(file.data as CFData, nil),
              CGImageSourceGetCount(source) == 1, let type = CGImageSourceGetType(source),
              UTType(type as String)?.conforms(to: .image) == true,
              let rgb = CGColorSpace(name: CGColorSpace.sRGB) else { throw invalidPhoto }
        for side in [2048, 1536, 1024, 768] {
            try Task.checkCancellation()
            let options: [String: Any] = [
                kCGImageSourceCreateThumbnailFromImageAlways as String: true,
                kCGImageSourceCreateThumbnailWithTransform as String: true,
                kCGImageSourceThumbnailMaxPixelSize as String: side
            ]
            guard let image = CGImageSourceCreateThumbnailAtIndex(source, 0, options as CFDictionary),
                  image.width <= side, image.height <= side,
                  let canvas = CGContext(data: nil, width: image.width, height: image.height, bitsPerComponent: 8,
                                         bytesPerRow: 0, space: rgb, bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue)
            else { throw invalidPhoto }
            // Encode fresh pixels only, without the source's EXIF or location.
            let bounds = CGRect(x: 0, y: 0, width: CGFloat(image.width), height: CGFloat(image.height))
            canvas.setFillColor(red: 1, green: 1, blue: 1, alpha: 1)
            canvas.fill(bounds)
            canvas.draw(image, in: bounds)
            let data = NSMutableData()
            guard let raster = canvas.makeImage(),
                  let output = CGImageDestinationCreateWithData(data, UTType.jpeg.identifier as CFString, 1, nil)
            else { throw invalidPhoto }
            CGImageDestinationAddImage(output, raster, [kCGImageDestinationLossyCompressionQuality as String: 0.84] as CFDictionary)
            guard CGImageDestinationFinalize(output) else { throw invalidPhoto }
            if data.length <= 1_500_000 { return data as Data }
        }
        throw invalidPhoto
        #else
        guard file.mimeType == "image/jpeg", file.data.count <= 1_500_000,
              file.data.starts(with: [0xff, 0xd8, 0xff]), file.data.suffix(2).elementsEqual([0xff, 0xd9]) else { throw invalidPhoto }
        return file.data
        #endif
    }

    // The local thread has no server-side actions, jobs, or integrations.
    public func opensGoogle() async throws -> Bool { false }
    public func waiting() -> Waiting { Waiting(gesamt: .init(meldungen: 0, freigaben: 0)) }
    public func providers() -> [AIProvider] { [] }
    public func models() -> [ModelProvider] { [] }
    public func usage(since midnight: Date) -> UsageToday? { nil }
    public func frontierCard(in conversation: Int) -> FrontierCard? { nil }
    public func approvals(conversation: Int?) -> [Approval] { [] }
    public func notices() -> [Notice] { [] }
    public func goals() -> [Goal] { [] }
    public func reports(goal: Int) -> [GoalReport] { [] }
    public func agents() -> [Agent] { [] }
    public func closeVoice(_ connection: VoiceConnection) {}
    public func status() throws -> LukasStatus { throw Self.unavailable }
    public func brain() throws -> Brain { throw Self.unavailable }
    public func enter(balance usd: Double, for account: String) throws { throw Self.unavailable }
    public func stop(conversation: Int, turn: UUID?) throws { throw Self.unavailable }
    public func rate(message: Int, in conversation: Int, good: Bool, note: String) throws { throw Self.unavailable }
    public func decideFrontier(_ card: FrontierCard, in conversation: Int, allow: Bool, model: String?, language: String) throws -> FrontierCard? { throw Self.unavailable }
    public func decide(_ approval: Int, _ decision: ApprovalDecision) throws -> Approval { throw Self.unavailable }
    public func answer(notice: Int, text: String) throws { throw Self.unavailable }
    public func markRead(notice: Int) throws { throw Self.unavailable }
    public func save(goal: GoalDraft, as id: Int?) throws -> Goal { throw Self.unavailable }
    public func move(goal: Int, _ step: GoalStep) throws -> Goal { throw Self.unavailable }
    public func run(goal: Int) throws -> Goal { throw Self.unavailable }
    public func answer(goal: Int, _ answers: [String]) throws -> Goal { throw Self.unavailable }
    public func delete(goal: Int) throws { throw Self.unavailable }
    public func emergencyStop() throws -> EmergencyStop { throw Self.unavailable }
    public func setEmergencyStop(_ active: Bool, reason: String) throws -> EmergencyStop { throw Self.unavailable }
    public func openVoice(_ sdp: String) throws -> VoiceConnection { throw Self.unavailable }
}
