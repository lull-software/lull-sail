import Foundation
import Security

/// Keeps one item in the Keychain, on this device only and out of every backup.
enum KeyVault {
    private static let item: [String: Any] = [
        kSecClass as String: kSecClassGenericPassword,
        kSecAttrService as String: "software.lull.sail",
        kSecAttrAccount as String: "pc"
    ]

    static func save(_ data: Data) -> Bool {
        forget()
        var new = item
        new[kSecValueData as String] = data
        new[kSecAttrAccessible as String] = kSecAttrAccessibleWhenUnlockedThisDeviceOnly
        return SecItemAdd(new as CFDictionary, nil) == errSecSuccess
    }

    static func read() -> Data? {
        var query = item
        query[kSecReturnData as String] = true
        var found: CFTypeRef?
        guard SecItemCopyMatching(query as CFDictionary, &found) == errSecSuccess else { return nil }
        return found as? Data
    }

    static func forget() {
        SecItemDelete(item as CFDictionary)
    }
}
