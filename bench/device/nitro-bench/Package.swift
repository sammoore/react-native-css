// swift-tools-version: 6.4

import PackageDescription

// React Native 0.88 links autolinked SPM packages under
// ios/build/generated/autolinking/libs/<PackageName>.
let reactHeaders: [Target.Dependency] = [
  .product(name: "ReactHeaders", package: "ReactNative"),
  .product(name: "ReactNativeHeaders", package: "ReactNative"),
  .product(name: "ReactNativeDependenciesHeaders", package: "ReactNative"),
]

let cxxSettings: [CXXSetting] = [
  .define("DEBUG", .when(configuration: .debug)),
  .define("NDEBUG", .when(configuration: .release)),
  .define("NITRO_JSI_HAS_FAST_UTF16", to: "false"),
]

let package = Package(
  name: "BenchNative",
  platforms: [.iOS(.v16)],
  products: [
    .library(
      name: "BenchNative",
      targets: ["BenchNative"]
    )
  ],
  dependencies: [
    .package(name: "ReactNative", path: "../../../../xcframeworks"),
    .package(name: "NitroModules", path: "../NitroModules"),
  ],
  targets: [
    .target(
      name: "BenchNative",
      dependencies: [
        .product(name: "NitroModules", package: "NitroModules"),
      ] + reactHeaders,
      path: ".",
      sources: ["cpp", "apple"],
      publicHeadersPath: "cpp",
      cxxSettings: cxxSettings
    )
  ],
  cxxLanguageStandard: .cxx20
)
