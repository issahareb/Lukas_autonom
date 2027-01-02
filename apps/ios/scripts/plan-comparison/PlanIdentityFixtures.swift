// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
#if DEBUG && LUKAS_PLAN_COMPARISON
import Foundation
import Security

private enum IdentityFixtureFailure: Error {
    case key, signing, unexpectedIdentity, accepted(String)
}

func checkPlanIdentity() throws {
    func encode(_ bytes: Data) -> String {
        bytes.base64EncodedString().replacingOccurrences(of: "+", with: "-")
            .replacingOccurrences(of: "/", with: "_").replacingOccurrences(of: "=", with: "")
    }

    // Generate a transient 2048-bit RSA pair. Only export the public key.
    let attributes: [String: Any] = [kSecAttrKeyType as String: kSecAttrKeyTypeRSA,
                                     kSecAttrKeySizeInBits as String: 2048]
    guard let signer = SecKeyCreateRandomKey(attributes as CFDictionary, nil),
          let publicKey = SecKeyCopyPublicKey(signer),
          let raw = SecKeyCopyExternalRepresentation(publicKey, nil) else { throw IdentityFixtureFailure.key }
    let der = raw as Data
    // Check the PKCS #1 layout and exponent 65537 before extracting the 256-byte modulus.
    guard der.count == 270, der.starts(with: [0x30, 0x82, 1, 0x0a, 2, 0x82, 1, 1, 0]),
          der.suffix(5).elementsEqual([2, 3, 1, 0, 1]) else { throw IdentityFixtureFailure.key }
    let jwk = ["kid": "local", "kty": "RSA", "alg": "RS256", "use": "sig",
               "n": encode(der.subdata(in: 9..<265)), "e": "AQAB"]
    let keys = try JSONSerialization.data(withJSONObject: ["keys": [jwk]])
    let now = Date(timeIntervalSince1970: 1_800_000_000)
    let claims: [String: Any] = [
        "iss": "https://auth.openai.com", "aud": "oaiapp_fixture", "sub": "owner", "nonce": "nonce",
        "email": "owner@example.invalid", "email_verified": true, "iat": 1_799_999_900, "exp": 1_800_000_060
    ]

    func sign(_ changes: [String: Any] = [:], algorithm: String = "RS256") throws -> String {
        let header = try JSONSerialization.data(withJSONObject: ["alg": algorithm, "kid": "local"])
        let body = try JSONSerialization.data(withJSONObject: claims.merging(changes) { _, value in value })
        let message = encode(header) + "." + encode(body)
        guard let signature = SecKeyCreateSignature(signer, .rsaSignatureMessagePKCS1v15SHA256,
                                                    Data(message.utf8) as CFData, nil) else {
            throw IdentityFixtureFailure.signing
        }
        return message + "." + encode(signature as Data)
    }

    func verify(_ token: String, _ jwks: Data) throws -> PlanIdentity {
        try PlanIdentity.verify(token, jwks: jwks, clientID: "oaiapp_fixture",
                                nonce: "nonce", expectedSubject: "owner", now: now)
    }

    func reject(_ reason: String, _ token: String, _ jwks: Data) throws {
        do { _ = try verify(token, jwks) }
        catch PlanError.identity { return }
        throw IdentityFixtureFailure.accepted(reason)
    }

    let valid = try sign()
    let owner = try verify(valid, keys)
    let unverified = try verify(sign(["aud": ["oaiapp_fixture"], "email_verified": false]), keys)
    guard owner.subject == "owner", owner.email == "owner@example.invalid", unverified.email == nil else {
        throw IdentityFixtureFailure.unexpectedIdentity
    }

    let parts = valid.split(separator: ".")
    let other = try sign(["email": "other@example.invalid"]).split(separator: ".")
    try reject("changed payload", "\(parts[0]).\(other[1]).\(parts[2])", keys)
    try reject("wrong algorithm", sign(algorithm: "none"), keys)
    try reject("ambiguous kid", valid, JSONSerialization.data(withJSONObject: ["keys": [jwk, jwk]]))
    try reject("malformed", "bad.token", keys)
    let invalid: [String: Any] = [
        "iss": "https://example.invalid", "aud": "other", "azp": "other", "nonce": "other", "sub": "other",
        "exp": 1_800_000_000, "iat": 1_800_000_006, "nbf": 1_800_000_006, "sid": " "
    ]
    for (claim, value) in invalid { try reject(claim, sign([claim: value]), keys) }
    try reject("extra audience", sign(["aud": ["oaiapp_fixture", "other"]]), keys)
}
#endif
