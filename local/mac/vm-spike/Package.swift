// swift-tools-version: 6.2
import PackageDescription

let package = Package(
    name: "vmspike",
    platforms: [.macOS("26.0")],
    dependencies: [
        .package(url: "https://github.com/apple/containerization.git", exact: "0.54.0")
    ],
    targets: [
        .executableTarget(
            name: "vmspike",
            dependencies: [
                .product(name: "Containerization", package: "containerization")
            ]
        )
    ]
)
