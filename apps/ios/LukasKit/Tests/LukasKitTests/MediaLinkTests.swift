// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import Foundation
import Testing
@testable import LukasKit
#if canImport(FoundationNetworking)
import FoundationNetworking
#endif

@Test func oneVideoLinkIsASuggestion() {
    for link in [
        "https://www.instagram.com/reel/demo/?foo=1", "https://x.com/demo/status/42",
        "https://twitter.com/demo/status/42/video/1", "https://youtube.com/watch?v=abcdefghijk",
        "https://m.youtube.com/shorts/abcdefghijk", "https://youtu.be/abcdefghijk",
        "https://www.tiktok.com/@studio/video/1234", "https://vm.tiktok.com/demo"
    ] {
        #expect(MediaLink(link)?.url.absoluteString == link)
        #expect(MediaLink("Was passiert hier? " + link)?.url.absoluteString == link)
        #expect(MediaLink(link + " " + link) == nil)
    }
    for link in [
        "https://x.com/demo", "http://www.instagram.com/reel/test/",
        "https://instagram.com.evil.example/reel/demo", "https://user@x.com/demo/status/42",
        "https://x.com:404/demo/status/42", "https://www.youtube.com/watch?v=video",
        "https://music.youtube.com/watch?v=abcdefghijk", "https://youtube.com/watch?v=abcdefghijk&v=12345678901"
    ] { #expect(MediaLink(link) == nil) }
}

@Test func mediaRepliesRequireCompleteMatchingFiles() throws {
    let source = try #require(URL(string: "https://example.com/api/media/export"))
    let data = Data([1, 2, 3])
    func response(_ code: Int, _ size: Int, _ name: String = "lukas-media.mp4") throws -> HTTPURLResponse {
        try #require(HTTPURLResponse(url: source, statusCode: code, httpVersion: nil, headerFields: [
            "Content-Length": String(size), "Content-Type": "video/mp4",
            "Content-Disposition": "attachment; filename=\"\(name)\""
        ]))
    }
    let valid = try response(200, 3)
    let file = try LinkedVideo.file(valid, data)
    #expect(file.name == "lukas-media.mp4")
    #expect(file.data == data)
    for reply in try [response(206, 3), response(200, 4), response(200, 3, "../evil.mp4")] {
        #expect(throws: LukasError.self) { try LinkedVideo.file(reply, data) }
    }
}

@Test func onlyVideosFromLinksStayInTheApp() {
    func file(_ name: String, _ type: String) -> ChatFile {
        ChatFile(id: 1, messageId: nil, filename: name, mimeType: type, sizeBytes: 3, kind: "video", url: "", origin: nil, createdAt: .now)
    }
    #expect(file("lukas-media.mp4", "video/mp4").isFromLink)
    #expect(!file("holiday.mp4", "video/mp4").isFromLink)
    #expect(!file("lukas-media.mp4", "text/plain").isFromLink)
}
