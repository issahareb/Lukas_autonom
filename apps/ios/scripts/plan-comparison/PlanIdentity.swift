// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
#if DEBUG && LUKAS_PLAN_COMPARISON
import CryptoKit
import Foundation
import Security

/// Verify only the authorization-code flow's ID token. The caller supplies OpenAI's
/// JWKS directly. Never follow key URLs or use embedded keys from a token.
struct PlanIdentity: Sendable {
    let subject: String
    let email: String?

    static func verify(_ token: String, jwks: Data, clientID: String, nonce: String,
                       expectedSubject: String?, now: Date = Date()) throws -> PlanIdentity {
        guard token.utf8.count <= 65_536, jwks.count <= 1_048_576,
              !clientID.isEmpty, clientID != "dynamic_agent_client", !nonce.isEmpty else { throw PlanError.identity }
        let parts = token.split(separator: ".", omittingEmptySubsequences: false)
        let decoder = JSONDecoder()
        guard parts.count == 3, let headerData = decode(String(parts[0])),
              let header = try? decoder.decode(Header.self, from: headerData),
              header.alg == "RS256", header.crit == nil, header.b64 != false,
              !header.kid.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty,
              let keySet = try? decoder.decode(KeySet.self, from: jwks),
              let signature = decode(String(parts[2])) else { throw PlanError.identity }

        let matches = keySet.keys.filter { $0.kid?.utf8.elementsEqual(header.kid.utf8) == true }
        let message = Data(parts.prefix(2).joined(separator: ".").utf8)
        guard matches.count == 1, let key = matches[0].publicKey(),
              signature.count == SecKeyGetBlockSize(key),
              SecKeyVerifySignature(key, .rsaSignatureMessagePKCS1v15SHA256,
                                    message as CFData, signature as CFData, nil),
              let payload = decode(String(parts[1])),
              let claims = try? decoder.decode(Claims.self, from: payload) else { throw PlanError.identity }

        let timestamp = now.timeIntervalSince1970
        guard claims.iss == "https://auth.openai.com", claims.aud.values == [clientID],
              claims.azp == nil || claims.azp == clientID,
              claims.exp > timestamp, claims.iat <= timestamp + 5, claims.iat < claims.exp,
              (claims.nbf ?? 0) <= timestamp + 5,
              SHA256.hash(data: Data(claims.nonce.utf8)) == SHA256.hash(data: Data(nonce.utf8)),
              !claims.sub.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty,
              claims.sid?.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty != true,
              expectedSubject.map({ $0.utf8.elementsEqual(claims.sub.utf8) }) ?? true else { throw PlanError.identity }
        return PlanIdentity(subject: claims.sub, email: claims.email_verified == true ? claims.email : nil)
    }

    private struct Header: Decodable {
        let alg, kid: String
        let crit: [String]?
        let b64: Bool?
    }

    private struct Claims: Decodable {
        let iss, sub, nonce: String
        let aud: Audience
        let azp, sid, email: String?
        let email_verified: Bool?
        let exp, iat: Double
        let nbf: Double?
    }

    // OIDC accepts either representation. This client trusts no additional audiences.
    private struct Audience: Decodable {
        let values: [String]
        init(from decoder: Decoder) throws {
            let value = try decoder.singleValueContainer()
            if let single = try? value.decode(String.self) { values = [single] }
            else { values = try value.decode([String].self) }
        }
    }

    private static func decode(_ value: String) -> Data? {
        let base64 = value.replacingOccurrences(of: "-", with: "+").replacingOccurrences(of: "_", with: "/")
        let padded = base64 + String(repeating: "=", count: (4 - base64.utf8.count % 4) % 4)
        guard !value.isEmpty, !value.contains(where: { "+/=".contains($0) }),
              let bytes = Data(base64Encoded: padded), bytes.base64EncodedString() == padded else { return nil }
        return bytes
    }

    private struct KeySet: Decodable { let keys: [JWK] }

    private struct JWK: Decodable {
        let kid, kty, alg, use, n, e: String?
        let key_ops: [String]?

        func publicKey() -> SecKey? {
            guard kty == "RSA", alg == nil || alg == "RS256", use == nil || use == "sig",
                  key_ops?.contains("verify") ?? true,
                  let n, let e, let modulus = PlanIdentity.decode(n), let exponent = PlanIdentity.decode(e),
                  (256...1024).contains(modulus.count), modulus[0] != 0,
                  modulus.count > 256 || modulus[0] >= 128,
                  (1...8).contains(exponent.count), exponent[0] != 0 else { return nil }
            // SecKey imports an RSA public key as a PKCS #1 DER sequence of two positive integers.
            let bytes = Self.der(0x30, Self.integer(modulus) + Self.integer(exponent))
            let attributes: [String: Any] = [kSecAttrKeyType as String: kSecAttrKeyTypeRSA,
                                             kSecAttrKeyClass as String: kSecAttrKeyClassPublic]
            return SecKeyCreateWithData(bytes as CFData, attributes as CFDictionary, nil)
        }

        private static func integer(_ bytes: Data) -> Data {
            der(0x02, bytes[0] >= 128 ? Data([0]) + bytes : bytes)
        }

        private static func der(_ tag: UInt8, _ body: Data) -> Data {
            let size = body.count
            if size < 128 { return Data([tag, UInt8(size)]) + body }
            if size < 256 { return Data([tag, 0x81, UInt8(size)]) + body }
            return Data([tag, 0x82, UInt8(size >> 8), UInt8(size & 0xff)]) + body
        }
    }
}
#endif
