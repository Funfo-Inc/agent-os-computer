// swift-tools-version: 6.2
import PackageDescription

// The local edition's VM: the whole app (data stack, agent computer, web app)
// as containers in one Linux VM on macOS's own Virtualization framework, with
// no Docker. See README.md.
let package = Package(
    name: "agentos-vm",
    platforms: [.macOS("26.0")],
    dependencies: [
        .package(url: "https://github.com/apple/containerization.git", exact: "0.54.0"),
        .package(url: "https://github.com/apple/swift-system.git", from: "1.4.0"),
    ],
    targets: [
        .executableTarget(
            name: "agentos-vm",
            dependencies: [
                .product(name: "Containerization", package: "containerization"),
                .product(name: "ContainerizationEXT4", package: "containerization"),
                .product(name: "ContainerizationOCI", package: "containerization"),
                .product(name: "ContainerizationOS", package: "containerization"),
                .product(name: "ContainerizationExtras", package: "containerization"),
                .product(name: "SystemPackage", package: "swift-system"),
            ],
            resources: [.copy("Resources")]
        )
    ]
)
