// swift-tools-version: 6.0
// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import PackageDescription

// Everything the app needs except its views. Builds on Linux too, so the
// conversation with the server can be tested without a Mac.
let package = Package(
    name: "LukasKit",
    platforms: [.iOS(.v17), .macOS(.v14)],
    products: [.library(name: "LukasKit", targets: ["LukasKit"])],
    targets: [
        .target(name: "LukasKit"),
        .testTarget(name: "LukasKitTests", dependencies: ["LukasKit"]),
    ]
)
