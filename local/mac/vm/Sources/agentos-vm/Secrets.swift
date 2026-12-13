import CryptoKit
import Foundation

/// Every secret the stack uses, made on this machine the first time it starts
/// and kept in the VM's home folder (readable by the owner only). Nothing here
/// is a shared default: the Docker edition's data stack runs on the Supabase
/// CLI's public development keys, which is fine behind Docker's own network
/// and not fine in a VM where every container shares one.
struct Secrets: Codable {
    var dbPassword: String
    /// Signs every sign-in and API token (HS256).
    var jwtSecret: String
    /// The two long-lived API tokens, signed with `jwtSecret`.
    var anonKey: String
    var serviceKey: String
    var s3KeyId: String
    var s3KeySecret: String
    var pgsodiumKey: String
    /// The agent computer's id and the secret it shares with the web app.
    var tenantId: String
    var runtimeSecret: String
    var runtimeEncryptionKey: String
    var appEncryptionKey: String
    var runtimeGatewaySecret: String
    var cronSecret: String

    static func loadOrCreate(at url: URL) throws -> Secrets {
        if let data = try? Data(contentsOf: url) {
            return try JSONDecoder().decode(Secrets.self, from: data)
        }
        let jwtSecret = randomHex(32)
        let secrets = Secrets(
            dbPassword: randomHex(24),
            jwtSecret: jwtSecret,
            anonKey: signedToken(role: "anon", secret: jwtSecret),
            serviceKey: signedToken(role: "service_role", secret: jwtSecret),
            s3KeyId: randomHex(16),
            s3KeySecret: randomHex(32),
            pgsodiumKey: randomHex(32),
            tenantId: UUID().uuidString.lowercased(),
            runtimeSecret: randomHex(32),
            runtimeEncryptionKey: randomHex(32),
            appEncryptionKey: randomHex(32),
            runtimeGatewaySecret: randomHex(32),
            cronSecret: randomHex(32)
        )
        let encoder = JSONEncoder()
        encoder.outputFormatting = [.prettyPrinted, .sortedKeys]
        let data = try encoder.encode(secrets)
        guard FileManager.default.createFile(atPath: url.path, contents: data, attributes: [.posixPermissions: 0o600])
        else { throw VMError("could not write \(url.path)") }
        return secrets
    }

    /// Put the secrets where a settings file names them (`{{JWT_SECRET}}`, ...).
    func fill(_ text: String) -> String {
        var out = text
        for (name, value) in [
            "DB_PASSWORD": dbPassword, "JWT_SECRET": jwtSecret, "ANON_KEY": anonKey, "SERVICE_KEY": serviceKey,
            "S3_KEY_ID": s3KeyId, "S3_KEY_SECRET": s3KeySecret, "PGSODIUM_KEY": pgsodiumKey,
        ] {
            out = out.replacingOccurrences(of: "{{\(name)}}", with: value)
        }
        return out
    }
}

func randomHex(_ bytes: Int) -> String {
    var generator = SystemRandomNumberGenerator()
    return (0..<bytes).map { _ in String(format: "%02x", UInt8.random(in: .min ... .max, using: &generator)) }.joined()
}

/// A token for one database role, good for ten years, as the data stack's
/// services expect: the role is in the `role` claim.
func signedToken(role: String, secret: String) -> String {
    func base64URL(_ data: Data) -> String {
        data.base64EncodedString()
            .replacingOccurrences(of: "+", with: "-")
            .replacingOccurrences(of: "/", with: "_")
            .replacingOccurrences(of: "=", with: "")
    }
    let now = Int(Date().timeIntervalSince1970)
    let header = base64URL(Data(#"{"alg":"HS256","typ":"JWT"}"#.utf8))
    let claims = #"{"iss":"agent-os-local","role":"\#(role)","iat":\#(now),"exp":\#(now + 10 * 365 * 86_400)}"#
    let signing = "\(header).\(base64URL(Data(claims.utf8)))"
    let signature = HMAC<SHA256>.authenticationCode(for: Data(signing.utf8), using: SymmetricKey(data: Data(secret.utf8)))
    return "\(signing).\(base64URL(Data(signature)))"
}

struct VMError: Error, CustomStringConvertible {
    let description: String
    init(_ description: String) { self.description = description }
}
