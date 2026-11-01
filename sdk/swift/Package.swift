// swift-tools-version:5.9
import PackageDescription

let package = Package(
    name: "Bablefy",
    platforms: [.iOS(.v13), .macOS(.v10_15), .tvOS(.v13), .watchOS(.v6)],
    products: [.library(name: "Bablefy", targets: ["Bablefy"])],
    targets: [
        .target(name: "Bablefy"),
        .testTarget(name: "BablefyTests", dependencies: ["Bablefy"]),
    ]
)
