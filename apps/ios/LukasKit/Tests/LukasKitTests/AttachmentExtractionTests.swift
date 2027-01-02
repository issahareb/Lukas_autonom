// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import Foundation
import Testing
@testable import LukasKit

struct AttachmentExtractionTests {
    @Test func requiresBothAvailabilityAndConsentForEachOperation() throws {
        let account = try JSONDecoder().decode(LukasCloud.Account.self, from: Data("""
            {"id":"983e40bb-21db-4ab8-b715-c6d3e152428f","name":"Test","email":"","aiAllowed":true,
             "signIn":["apple"],"plan":"pro","title":"Pro","storage":{"used":0,"total":1000},
             "modal":{"available":["whisper"],"enabled":["ocr","whisper"],"revision":"fixture"}}
            """.utf8))
        #expect(!AttachmentExtraction.ocr.permits(account))
        #expect(AttachmentExtraction.whisper.permits(account))
        #expect(!AttachmentExtraction.whisper.permits(nil))
        var revoked = account
        revoked.aiAllowed = false
        #expect(!AttachmentExtraction.whisper.permits(revoked))
    }

    @Test func audioAndDocumentInputsAreDistinct() {
        #expect(AttachmentExtraction.ocr.mimeType(forExtension: "PDF") == "application/pdf")
        #expect(AttachmentExtraction.whisper.mimeType(forExtension: "m4a") == "audio/mp4")
        #expect(AttachmentExtraction.ocr.mimeType(forExtension: "wav") == nil)
        #expect(AttachmentExtraction.whisper.mimeType(forExtension: "pdf") == nil)
        #expect(AttachmentExtraction.whisper.mimeType(forExtension: "mp4") == nil)
    }
}
