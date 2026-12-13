// A feasibility check: boot Linux containers on this Mac with Apple's own
// virtualization, with no Docker.
//
//   vmspike hello   <kernel> <state>                 a small Linux container
//   vmspike runtime <kernel> <state> <oci-dir>       our agent computer image
import Containerization
import ContainerizationOS
import Foundation

final class OutWriter: Writer, @unchecked Sendable {
    func write(_ data: Data) throws { FileHandle.standardOutput.write(data) }
    func close() throws {}
}

@main
struct Spike {
    static let initfs = "ghcr.io/apple/containerization/vminit:0.54.0"

    static func main() async throws {
        let args = CommandLine.arguments
        guard args.count >= 4 else {
            print("usage: vmspike hello|runtime <kernel> <state> [oci-dir]")
            return
        }
        let kernel = Kernel(path: URL(fileURLWithPath: args[2]), platform: .linuxArm)
        let stateRoot = URL(fileURLWithPath: args[3])
        var manager = try await ContainerManager(
            kernel: kernel, initfsReference: initfs, root: stateRoot, network: try VmnetNetwork())
        if args[1] == "runtime" {
            try await runtime(&manager, ociDir: URL(fileURLWithPath: args[4]))
        } else {
            try await hello(&manager)
        }
    }

    static func hello(_ manager: inout ContainerManager) async throws {
        let id = "agent-os-vm-spike"
        try? manager.delete(id)
        let container = try await manager.create(
            id, reference: "docker.io/library/alpine:3.20", rootfsSizeInBytes: 2.gib()
        ) { @Sendable config in
            config.cpus = 2
            config.memoryInBytes = 1024.mib()
            config.process.arguments = ["/bin/sh", "-c", "uname -a; echo hello-from-a-linux-vm"]
            config.process.stdout = OutWriter()
            config.process.stderr = OutWriter()
        }
        try await container.create()
        try await container.start()
        print("exit status: \(try await container.wait())")
        try await container.stop()
        try? manager.delete(id)
    }

    /// Boot the real agent computer image and ask it for its health.
    static func runtime(_ manager: inout ContainerManager, ociDir: URL) async throws {
        let id = "agent-os-runtime-spike"
        try? manager.delete(id)
        let loadStart = Date()
        let images = try await manager.imageStore.load(from: ociDir)
        guard let image = images.first else {
            print("no image found in \(ociDir.path)")
            return
        }
        print("loaded \(image.reference) in \(secs(loadStart))s")

        // Made at each run: this VM is thrown away when the spike ends.
        let secret = UUID().uuidString
        let unpackStart = Date()
        let container = try await manager.create(id, image: image, rootfsSizeInBytes: 16.gib()) { @Sendable config in
            config.cpus = 4
            config.memoryInBytes = 4096.mib()
            config.process.environmentVariables += [
                "TENANT_ID=00000000-0000-4000-8000-000000000001",
                "FUNFO_GATEWAY_SECRET=\(secret)",
                "MASTRA_SANDBOX_ISOLATION=bwrap",
            ]
            config.process.stdout = OutWriter()
            config.process.stderr = OutWriter()
        }
        print("unpacked the image to a disk in \(secs(unpackStart))s")

        let bootStart = Date()
        try await container.create()
        try await container.start()
        let address = container.interfaces.first.map { "\($0.ipv4Address)" } ?? ""
        let ip = address.split(separator: "/").first.map(String.init) ?? ""
        print("started; address \(address)")

        var answered = false
        for _ in 0..<60 {
            try await Task.sleep(nanoseconds: 2_000_000_000)
            guard let url = URL(string: "http://\(ip):8080/health") else { break }
            var request = URLRequest(url: url, timeoutInterval: 3)
            request.setValue("Bearer \(secret)", forHTTPHeaderField: "Authorization")
            if let (data, response) = try? await URLSession.shared.data(for: request),
                (response as? HTTPURLResponse)?.statusCode == 200
            {
                print("health after \(secs(bootStart))s: \(String(data: data, encoding: .utf8) ?? "")")
                answered = true
                break
            }
        }
        if !answered { print("no health answer after \(secs(bootStart))s") }
        try await container.stop()
        try? manager.delete(id)
    }

    static func secs(_ since: Date) -> String { String(format: "%.1f", Date().timeIntervalSince(since)) }
}
