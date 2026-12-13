import CryptoKit
import Foundation

/// The signature on a release's list.
///
/// A Mac downloads its images from a file store. The list (`release.json`)
/// names every file by its hash, so whoever writes the list decides what every
/// Mac runs. A list from the web is therefore only used when it is signed with
/// our key: the app is built with the public half (`--release-key`, from
/// `AgentOSReleaseKey` in its Info.plist), and `local/mac/publish.sh` signs
/// with the private half, which lives in 1Password and nowhere else.
///
/// The signature is Ed25519 over the bytes of `release.json`, base64, in
/// `release.json.sig` beside it.
///
///   agentos-vm release-key new                  a new pair, printed once
///   agentos-vm release-key sign <release.json>  writes <release.json>.sig
///   agentos-vm release-key verify <release.json> --release-key <public key>
///
/// The same key signs the installer of a newer app. The app updates itself
/// with Sparkle, built with this public half as its `SUPublicEDKey`, and
/// Sparkle opens only an installer whose Ed25519 signature over the file's
/// bytes it carries (`sparkle:edSignature` in publish.sh's appcast.xml):
///
///   agentos-vm release-key sign-installer <Agent-OS.dmg>    prints the signature
///   agentos-vm release-key verify-installer <Agent-OS.dmg> <signature> --release-key <public key>
///
/// The signing commands read the private key from the environment
/// (`AGENT_OS_RELEASE_SIGNING_KEY`), never from their arguments, which other
/// programs on the Mac can read.
enum ReleaseKey {
    static let signingKeyName = "AGENT_OS_RELEASE_SIGNING_KEY"

    /// Whether `data` is a disk image: the last 512 bytes of one are its
    /// trailer, which starts with "koly".
    static func isDiskImage(_ data: Data) -> Bool {
        data.count >= 512 && data.suffix(512).prefix(4).elementsEqual("koly".utf8)
    }

    /// Whether `signature` (the contents of the `.sig` file) is ours for `data`.
    static func verify(_ data: Data, signature: Data, key: Data) -> Bool {
        let text = String(decoding: signature, as: UTF8.self).trimmingCharacters(in: .whitespacesAndNewlines)
        guard let raw = Data(base64Encoded: text),
              let publicKey = try? Curve25519.Signing.PublicKey(rawRepresentation: key)
        else { return false }
        return publicKey.isValidSignature(raw, for: data)
    }

    /// The public key an app was built with, from its `--release-key` option.
    static func publicKey(_ text: String?) throws -> Data? {
        guard let text = text?.trimmingCharacters(in: .whitespacesAndNewlines), !text.isEmpty else { return nil }
        guard let key = Data(base64Encoded: text), key.count == 32 else {
            throw VMError("--release-key is not a release key")
        }
        return key
    }

    static func command(_ arguments: [String]) throws {
        func option(_ name: String) -> String? {
            guard let index = arguments.firstIndex(of: name), index + 1 < arguments.count else { return nil }
            return arguments[index + 1]
        }
        switch arguments.first {
        case "new":
            let key = Curve25519.Signing.PrivateKey()
            print("private (keep it in 1Password as \(signingKeyName), and nowhere else):")
            print(key.rawRepresentation.base64EncodedString())
            print("public (build the app with it: AGENT_OS_RELEASE_KEY):")
            print(key.publicKey.rawRepresentation.base64EncodedString())
        case "public":
            print(try privateKey().publicKey.rawRepresentation.base64EncodedString())
        case "sign":
            guard arguments.count >= 2 else { throw VMError("usage: agentos-vm release-key sign <release.json>") }
            let file = URL(fileURLWithPath: arguments[1])
            let data = try Data(contentsOf: file)
            // A list that cannot be read must not be signed: a Mac would trust it.
            _ = try JSONDecoder().decode(Release.self, from: data)
            let signature = try privateKey().signature(for: data)
            try Data((signature.base64EncodedString() + "\n").utf8)
                .write(to: file.appendingPathExtension("sig"), options: .atomic)
        case "verify":
            guard arguments.count >= 2, let key = try publicKey(option("--release-key")) else {
                throw VMError("usage: agentos-vm release-key verify <release.json> --release-key <public key>")
            }
            let file = URL(fileURLWithPath: arguments[1])
            let data = try Data(contentsOf: file)
            guard let signature = try? Data(contentsOf: file.appendingPathExtension("sig")),
                  verify(data, signature: signature, key: key)
            else { throw VMError("\(file.path) is not signed with that key") }
            print("signed")
        case "sign-installer":
            guard arguments.count >= 2 else { throw VMError("usage: agentos-vm release-key sign-installer <Agent-OS.dmg>") }
            let data = try Data(contentsOf: URL(fileURLWithPath: arguments[1]))
            // Only an installer: a list goes through `sign`, which reads it first.
            guard isDiskImage(data) else { throw VMError("\(arguments[1]) is not a disk image") }
            print(try privateKey().signature(for: data).base64EncodedString())
        case "verify-installer":
            guard arguments.count >= 3, let key = try publicKey(option("--release-key")) else {
                throw VMError("usage: agentos-vm release-key verify-installer <Agent-OS.dmg> <signature> --release-key <public key>")
            }
            let data = try Data(contentsOf: URL(fileURLWithPath: arguments[1]))
            guard verify(data, signature: Data(arguments[2].utf8), key: key) else {
                throw VMError("\(arguments[1]) is not signed with that key")
            }
            print("signed")
        default:
            throw VMError("usage: agentos-vm release-key new | public | sign <release.json> | verify <release.json> --release-key <public key> | sign-installer <dmg> | verify-installer <dmg> <signature> --release-key <public key>")
        }
    }

    private static func privateKey() throws -> Curve25519.Signing.PrivateKey {
        let text = (ProcessInfo.processInfo.environment[signingKeyName] ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        guard let raw = Data(base64Encoded: text), let key = try? Curve25519.Signing.PrivateKey(rawRepresentation: raw) else {
            throw VMError("\(signingKeyName) is not set, or is not a release signing key")
        }
        return key
    }
}
