// swift-tools-version: 6.0
import PackageDescription

let package = Package(
    name: "PressInsertMacNative",
    platforms: [.macOS(.v13)],
    products: [
        .executable(name: "PressInsert", targets: ["PressInsertApp"])
    ],
    targets: [
        .target(
            name: "PressInsertCore",
            linkerSettings: [.linkedLibrary("sqlite3")]
        ),
        .target(
            name: "PressInsertMac",
            dependencies: ["PressInsertCore"]
        ),
        .executableTarget(
            name: "PressInsertApp",
            dependencies: ["PressInsertCore", "PressInsertMac"],
            swiftSettings: [.swiftLanguageMode(.v5)]
        ),
        .executableTarget(
            name: "PressInsertCoreChecks",
            dependencies: ["PressInsertCore"],
            path: "Tests/PressInsertCoreChecks",
            swiftSettings: [.swiftLanguageMode(.v5)]
        ),
    ],
    swiftLanguageModes: [.v5]
)
