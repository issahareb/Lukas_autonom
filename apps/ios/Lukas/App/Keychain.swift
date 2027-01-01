// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import Foundation
import Security
import LukasKit

/// The access code stays on this phone: not in a backup, not in iCloud.
enum Keychain {
    private static var query: [String: Any] {
        [kSecClass as String: kSecClassGenericPassword,
         kSecAttrService as String: "digital.hareb.lukas",
         kSecAttrAccount as String: "access-code"]
    }

    static func save(_ code: String) -> Bool {
        delete()
        var item = query
        item[kSecValueData as String] = Data(code.utf8)
        // The background check runs while the phone is locked.
        item[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
        return SecItemAdd(item as CFDictionary, nil) == errSecSuccess
    }

    static func read() -> String? {
        var item = query
        item[kSecReturnData as String] = true
        var found: CFTypeRef?
        guard SecItemCopyMatching(item as CFDictionary, &found) == errSecSuccess, let data = found as? Data else { return nil }
        return String(data: data, encoding: .utf8)
    }

    static func delete() { SecItemDelete(query as CFDictionary) }

    /// Separate from the session key. Unavailable in background refresh while locked.
    private static var setupQuery: [String: Any] {
        var item = query
        item[kSecAttrAccount as String] = "profile-setup"
        return item
    }

    struct Setup: Codable {
        let server: String
        let account: UUID
        /// Only an explicit "Later" stores a nil draft.
        let draft: Meeting.Draft?
    }

    static func setup(server: String, account: UUID) -> Setup? {
        var item = setupQuery
        item[kSecReturnData as String] = true
        var result: CFTypeRef?
        guard SecItemCopyMatching(item as CFDictionary, &result) == errSecSuccess,
              let data = result as? Data, let saved = try? JSONDecoder().decode(Setup.self, from: data),
              saved.server == server, saved.account == account else { return nil }
        return saved
    }

    @discardableResult static func saveSetup(_ saved: Setup) -> Bool {
        guard let data = try? JSONEncoder().encode(saved) else { return false }
        let values = [kSecValueData as String: data]
        let status = SecItemUpdate(setupQuery as CFDictionary, values as CFDictionary)
        if status != errSecItemNotFound { return status == errSecSuccess }
        var item = setupQuery
        item[kSecValueData as String] = data
        item[kSecAttrAccessible as String] = kSecAttrAccessibleWhenUnlockedThisDeviceOnly
        return SecItemAdd(item as CFDictionary, nil) == errSecSuccess
    }

    static func clearSetup() { SecItemDelete(setupQuery as CFDictionary) }
}
