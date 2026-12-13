import Foundation

/// Run with the Mac shell's sources: swiftc local/mac/Places.swift
/// local/mac/tests/PlacesTests.swift -o /tmp/check-places && /tmp/check-places
@main
enum PlacesTests {
    static func main() {
        let places = Places(mac: URL(string: "http://127.0.0.1:3110")!, cloud: Places.defaultCloud,
                            appPorts: [3110, 55331, 8190])
        func url(_ text: String) -> URL { URL(string: text)! }

        // Only the web apps' own origins may talk to the window.
        precondition(places.page(url("http://127.0.0.1:3110/acme/chat")) == .mac)
        precondition(places.page(url("https://www.agent-os.sh/acme/chat?x=1")) == .cloud)
        precondition(places.page(url("https://www.agent-os.sh:443/")) == .cloud)
        precondition(places.page(scheme: "https", host: "www.agent-os.sh", port: 0) == .cloud)
        precondition(places.page(scheme: "http", host: "127.0.0.1", port: 3110) == .mac)
        precondition(places.page(url("http://www.agent-os.sh/")) == nil)
        precondition(places.page(url("https://agent-os.sh/")) == nil)
        precondition(places.page(url("https://www.agent-os.sh.example.com/")) == nil)
        precondition(places.page(url("https://evil.example/www.agent-os.sh")) == nil)
        precondition(places.page(url("http://127.0.0.1:55331/auth/v1/verify")) == nil)
        precondition(places.page(url("http://localhost:3110/")) == nil)
        precondition(places.page(url("about:blank")) == nil)
        precondition(places.page(nil) == nil)

        // The window keeps both copies and this Mac's own other ports.
        precondition(places.window(url("http://127.0.0.1:55331/storage/v1/object/x")) == .mac)
        precondition(places.window(url("http://localhost:3110/")) == .mac)
        precondition(places.window(url("https://www.agent-os.sh/login")) == .cloud)
        precondition(places.window(url("https://accounts.google.com/o/oauth2/auth")) == nil)
        precondition(places.window(url("https://agent-os.sh/")) == nil)
        precondition(places.window(url("http://127.0.0.1:5173/")) == nil)
        precondition(places.window(url("mailto:someone@example.com")) == nil)

        // Any other port on this Mac is a program, for the Mac's own browser.
        precondition(places.window(url("http://localhost:5173/")) == nil)
        precondition(places.window(url("http://127.0.0.1/")) == nil)
        precondition(places.window(url("http://app.localhost:3000/")) == nil)

        // A cloud a developer runs on this Mac is the cloud, not a program.
        let dev = Places(mac: places.mac, cloud: Places.cloudAddress(environment: "http://localhost:3157/x", built: nil),
                         appPorts: places.appPorts)
        precondition(dev.cloud.absoluteString == "http://localhost:3157")
        precondition(dev.page(url("http://localhost:3157/login")) == .cloud)
        precondition(dev.window(url("http://localhost:3157/login")) == .cloud)
        precondition(dev.window(url("http://localhost:3158/")) == nil)

        // The origins the page script compares `location.origin` with.
        precondition(places.origin(of: .mac) == "http://127.0.0.1:3110")
        precondition(places.origin(of: .cloud) == "https://www.agent-os.sh")
        precondition(dev.origin(of: .cloud) == "http://localhost:3157")

        // The cloud opens on the app (sign-in when signed out), never its landing page.
        precondition(places.firstPage(of: .cloud).absoluteString == "https://www.agent-os.sh/app")
        precondition(dev.firstPage(of: .cloud).absoluteString == "http://localhost:3157/app")
        precondition(places.firstPage(of: .mac).absoluteString == "http://127.0.0.1:3110")
        precondition(places.window(places.firstPage(of: .cloud)) == .cloud)

        // Where the cloud is: a developer's choice, then the build's, then ours.
        precondition(Places.cloudAddress(environment: nil, built: nil) == Places.defaultCloud)
        precondition(Places.cloudAddress(environment: "", built: "  ") == Places.defaultCloud)
        precondition(Places.cloudAddress(environment: "https://preview.example.app/a?b", built: nil).absoluteString
            == "https://preview.example.app")
        precondition(Places.cloudAddress(environment: nil, built: "https://built.example").absoluteString
            == "https://built.example")
        // Plain http only on this Mac; anything else is ignored.
        precondition(Places.cloudAddress(environment: "http://example.com", built: nil) == Places.defaultCloud)
        precondition(Places.cloudAddress(environment: "javascript:alert(1)", built: nil) == Places.defaultCloud)
        precondition(Places.cloudAddress(environment: "not a url", built: "https://b.example").absoluteString
            == "https://b.example")

        // The data folder: the real app's is "Agent OS", whatever it is named;
        // only a development copy, known by its identifier, has its own.
        precondition(DataFolder.name(identifier: "sh.agent-os.local", appName: "Agent OS") == "Agent OS")
        precondition(DataFolder.name(identifier: "sh.agent-os.local", appName: "Agent OS Dev") == "Agent OS")
        precondition(DataFolder.name(identifier: "sh.agent-os.local", appName: nil) == "Agent OS")
        precondition(DataFolder.name(identifier: nil, appName: "Agent OS Dev") == "Agent OS")
        precondition(DataFolder.name(identifier: "sh.agent-os.localx.dev", appName: "Agent OS Dev") == "Agent OS")
        precondition(DataFolder.name(identifier: "com.example.other", appName: "Other") == "Agent OS")
        precondition(DataFolder.name(identifier: "sh.agent-os.local.dev", appName: "Agent OS Dev") == "Agent OS Dev")
        precondition(DataFolder.name(identifier: "sh.agent-os.local.new-user", appName: "Agent OS New User")
            == "Agent OS New User")
        // A development copy never gets the real folder, even with no usable
        // name of its own.
        precondition(DataFolder.name(identifier: "sh.agent-os.local.dev", appName: "Agent OS") == "Agent OS Dev")
        precondition(DataFolder.name(identifier: "sh.agent-os.local.dev", appName: nil) == "Agent OS Dev")
        precondition(DataFolder.name(identifier: "sh.agent-os.local.dev", appName: "  ") == "Agent OS Dev")
        precondition(DataFolder.name(identifier: "sh.agent-os.local.dev", appName: "../Agent OS") == "Agent OS Dev")
        precondition(DataFolder.name(identifier: "sh.agent-os.local.dev", appName: "..") == "Agent OS Dev")

        print("PlacesTests: all passed")
    }
}
