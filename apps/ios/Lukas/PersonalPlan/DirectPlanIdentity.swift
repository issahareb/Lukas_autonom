// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import CryptoKit
import Foundation
import Security

/// This is the entire identity exposed outside DirectPlanAuth. The session
/// identifier is local to Lukas and changes on each successful sign-in.
struct DirectPlanIdentity: Sendable {
    let session: String
    let account: String
    let models: [String]
    /// Opaque partition for local history across sessions of one verified
    /// registration. Separate workspaces can share a subject but not a client.
    let binding: String
}

enum DirectPlanProof {
    static func encoded(_ bytes: Data) -> String {
        bytes.base64EncodedString().replacingOccurrences(of: "+", with: "-")
            .replacingOccurrences(of: "/", with: "_").replacingOccurrences(of: "=", with: "")
    }

    static func digest(_ text: String) -> String {
        encoded(Data(SHA256.hash(data: Data(text.utf8))))
    }

    static func random() throws -> String {
        var buffer = [UInt8](repeating: 0, count: 32)
        guard SecRandomCopyBytes(kSecRandomDefault, 32, &buffer) == errSecSuccess else {
            throw DirectPlanError.unavailable
        }
        return encoded(Data(buffer))
    }

    private static func bytes(_ text: String) throws -> Data {
        let padded = text.replacingOccurrences(of: "_", with: "/").replacingOccurrences(of: "-", with: "+")
            + String(repeating: "=", count: (4 - text.utf8.count % 4) % 4)
        guard !text.isEmpty, let data = Data(base64Encoded: padded), encoded(data) == text else {
            throw DirectPlanError.invalid
        }
        return data
    }

    private struct Header: Decodable {
        let alg, kid: String
        let crit: [String]?
        let b64: Bool?
    }

    private struct Claims: Decodable {
        struct Audience: Decodable {
            let client: String
            init(from decoder: Decoder) throws {
                let box = try decoder.singleValueContainer()
                if let string = try? box.decode(String.self) { client = string }
                else {
                    let array = try box.decode([String].self)
                    guard array.count == 1 else { throw DirectPlanError.invalid }
                    client = array[0]
                }
            }
        }
        let iss, sub, nonce: String
        let aud: Audience
        let azp, sid: String?
        let exp, iat: TimeInterval
        let nbf: TimeInterval?
    }

    /// The issuer's key set is fetched separately from a fixed OpenAI URL.
    /// No token-controlled URL, certificate or embedded key is used.
    static func subjectHash(idToken: String, keySet: Data, client: String, nonce: String,
                            previous: String?, now: Date = Date()) throws -> String {
        guard idToken.utf8.count <= 65_536, keySet.count <= 1_048_576,
              !nonce.isEmpty, !client.isEmpty else { throw DirectPlanError.invalid }
        let sections = idToken.split(separator: ".", omittingEmptySubsequences: false).map(String.init)
        guard sections.count == 3 else { throw DirectPlanError.invalid }
        let json = JSONDecoder()
        guard let header = try? json.decode(Header.self, from: bytes(sections[0])),
              header.alg == "RS256", header.b64 != false, header.crit == nil,
              !header.kid.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty,
              let keys = try? json.decode(KeySet.self, from: keySet) else { throw DirectPlanError.invalid }
        let matching = keys.keys.filter { $0.kid == header.kid }
        guard matching.count == 1 else { throw DirectPlanError.invalid }
        let signer = try matching[0].signingKey()
        let input = Data((sections[0] + "." + sections[1]).utf8)
        let signature = try bytes(sections[2])
        guard signature.count == SecKeyGetBlockSize(signer),
              SecKeyVerifySignature(signer, .rsaSignatureMessagePKCS1v15SHA256,
                                    input as CFData, signature as CFData, nil),
              let claims = try? json.decode(Claims.self, from: bytes(sections[1])) else {
            throw DirectPlanError.invalid
        }
        let seconds = now.timeIntervalSince1970
        guard claims.iss == "https://auth.openai.com", claims.aud.client == client,
              claims.azp == nil || claims.azp == client, claims.exp > seconds,
              claims.iat < claims.exp, claims.iat <= seconds + 5, (claims.nbf ?? 0) <= seconds + 5,
              !claims.sub.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty,
              claims.sid?.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty != true,
              SHA256.hash(data: Data(nonce.utf8)) == SHA256.hash(data: Data(claims.nonce.utf8)) else {
            throw DirectPlanError.invalid
        }
        let hash = digest(claims.sub)
        guard previous == nil || previous == hash else { throw DirectPlanError.conflict }
        return hash
    }

    private struct KeySet: Decodable {
        let keys: [Key]
        struct Key: Decodable {
            let kid, alg, kty, use, n, e: String?
            let key_ops: [String]?

            func signingKey() throws -> SecKey {
                guard kty == "RSA", (alg ?? "RS256") == "RS256", (use ?? "sig") == "sig",
                      key_ops?.contains("verify") != false, let n, let e else { throw DirectPlanError.invalid }
                let modulus = try DirectPlanProof.bytes(n)
                let exponent = try DirectPlanProof.bytes(e)
                guard (256...1024).contains(modulus.count), modulus[0] != 0,
                      modulus.count > 256 || modulus[0] & 0x80 != 0,
                      (1...8).contains(exponent.count), exponent[0] != 0 else { throw DirectPlanError.invalid }

                // SecKey accepts a PKCS #1 public key. JWK numbers are unsigned,
                // whereas DER INTEGER needs a leading zero when its high bit is set.
                func field(_ tag: UInt8, _ content: Data) -> Data {
                    var value = Data([tag])
                    switch content.count {
                    case 0...127: value.append(UInt8(content.count))
                    case 128...255: value.append(contentsOf: [0x81, UInt8(content.count)])
                    default: value.append(contentsOf: [0x82, UInt8(content.count >> 8), UInt8(content.count % 256)])
                    }
                    value.append(content)
                    return value
                }
                var numbers = Data()
                for number in [modulus, exponent] {
                    var positive = Data()
                    if number[0] >= 128 { positive.append(0) }
                    positive.append(number)
                    numbers.append(field(0x02, positive))
                }
                let attributes = [kSecAttrKeyClass as String: kSecAttrKeyClassPublic,
                                  kSecAttrKeyType as String: kSecAttrKeyTypeRSA]
                guard let key = SecKeyCreateWithData(field(0x30, numbers) as CFData, attributes as CFDictionary, nil)
                else { throw DirectPlanError.invalid }
                return key
            }
        }
    }
}
