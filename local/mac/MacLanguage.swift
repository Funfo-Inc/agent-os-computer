import Foundation

/// The language of the texts this app draws itself: the window and the pages
/// it shows while Agent OS sets up, starts, updates, restarts or stops. They
/// follow the Mac (System Settings → General → Language & Region), as a Mac
/// app's own windows do: the first of the Mac's languages that Agent OS
/// speaks, else English, matched the way macOS matches them (Japanese after
/// an unsupported French is Japanese; Traditional Chinese is not Simplified).
///
/// The web app inside follows the language chosen in Agent OS instead, and
/// Sparkle's update window follows the Mac by itself (Info.plist's
/// CFBundleAllowMixedLocalizations lets it use its own Japanese and Chinese).
enum MacLanguage {
    case en, ja, zh

    /// Agent OS's languages (the web app's en, ja, zh-CN) as macOS names them.
    static let names = ["en", "ja", "zh-Hans"]

    static func pick(_ preferred: [String]) -> MacLanguage {
        switch Bundle.preferredLocalizations(from: names, forPreferences: preferred).first {
        case "ja": return .ja
        case "zh-Hans": return .zh
        default: return .en
        }
    }

    /// Read once at launch: a language changed in System Settings applies
    /// from the app's next start, as in other Mac apps. Set by the tests.
    static var current = pick(Locale.preferredLanguages)

    /// The page's `lang`, so WebKit draws Japanese and Chinese with their
    /// own forms of the characters they share.
    var tag: String {
        switch self {
        case .en: return "en"
        case .ja: return "ja"
        case .zh: return "zh-CN"
        }
    }
}

/// One text as this Mac's language has it. Every text gives all three, so a
/// new one cannot be added in English alone.
func macText(_ en: String, ja: String, zh: String) -> String {
    switch MacLanguage.current {
    case .en: return en
    case .ja: return ja
    case .zh: return zh
    }
}
