// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import Foundation
#if canImport(FoundationNetworking)
import FoundationNetworking
#endif

public enum MediaFormat: String, CaseIterable, Sendable {
    case mp4, mp3, m4a, original

    func file(_ head: HTTPURLResponse, _ data: Data) throws -> FileToSend {
        try ServerLine.check(head, data)
        let expected = [Self.mp4: "video/mp4", .mp3: "audio/mpeg", .m4a: "audio/mp4", .original: "application/octet-stream"]
        let extensions = self == .original
            ? ["mp4", "m4a", "mp3", "mov", "webm", "mkv", "mka", "avi", "wav", "ogv", "ogg", "flac", "aac"]
            : [rawValue]
        guard head.statusCode == 200, head.value(forHTTPHeaderField: "Content-Range") == nil,
              !data.isEmpty, head.expectedContentLength == Int64(data.count),
              let mime = head.mimeType, mime == expected[self],
              let ext = extensions.first(where: {
                  head.value(forHTTPHeaderField: "Content-Disposition") == "attachment; filename=\"lukas-media.\($0)\""
              }) else { throw LukasError.notLukas }
        return FileToSend(name: "lukas-media." + ext, mimeType: mime, data: data)
    }
}

/// A suggestion only. Parsing the draft never contacts a provider.
public struct MediaLink: Sendable, Identifiable {
    public let url: URL
    public let format: MediaFormat
    public var id: String { url.absoluteString }

    public init?(_ draft: String) {
        guard draft.utf8.count <= 10000, draft.contains("://") else { return nil }
        let links = draft.split(whereSeparator: { $0.isWhitespace }).filter { $0.contains("://") }
        guard links.count == 1, let first = links.first else { return nil }
        let text = first.trimmingCharacters(in: CharacterSet(charactersIn: "(<>.,!)]\"“”"))
        guard text.utf8.count <= 8192, !text.contains("\\"), text.components(separatedBy: "://").count == 2,
              let value = URL(string: text), value.scheme?.lowercased() == "https",
              value.user == nil, value.password == nil, value.port == nil,
              let host = value.host?.lowercased() else { return nil }
        let site = host.replacingOccurrences(of: #"^(www|mobile|m)\."#, with: "", options: .regularExpression)
        let path = value.path
        func matches(_ pattern: String) -> Bool { path.range(of: pattern, options: .regularExpression) != nil }
        switch site {
        case "x.com", "twitter.com": guard matches(#"^/(\w+|i/web)/status/[0-9]{1,24}(/video/1)?/?$"#) else { return nil }
        case "instagram.com", "instagr.am": guard matches(#"^/([\w.]+/)?(p|reels?|tv)/[\w-]+/?$"#) else { return nil }
        case "youtu.be": guard matches(#"^/[\w-]{11}/?$"#) else { return nil }
        case "youtube.com", "youtube-nocookie.com":
            let ids = URLComponents(url: value, resolvingAgainstBaseURL: false)?.queryItems?.filter { $0.name == "v" } ?? []
            guard matches(#"^/(shorts|embed|live)/[\w-]{11}/?$"#) ||
                (path == "/watch" && ids.count == 1 && ids.first?.value?.range(of: #"^[\w-]{11}$"#, options: .regularExpression) != nil)
            else { return nil }
        case "tiktok.com": guard matches(#"^/(@[\w.-]+/video/[0-9]+|t/[\w-]+)/?$"#) else { return nil }
        case "vm.tiktok.com", "vt.tiktok.com": guard matches(#"^/[\w-]+/?$"#) else { return nil }
        default: return nil
        }
        let words = draft.replacingOccurrences(of: String(first), with: "").lowercased().components(separatedBy: .alphanumerics.inverted)
        self.url = value
        self.format = MediaFormat.allCases.first { words.contains($0.rawValue) } ?? .mp4
    }
}
