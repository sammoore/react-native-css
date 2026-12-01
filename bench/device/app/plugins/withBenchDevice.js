/**
 * Expo config plugin for the on-device benchmark host app:
 *
 * Android:
 * - Permits cleartext HTTP to 127.0.0.1 / localhost in Release builds (for `adb reverse`).
 * - Keeps the screen awake during benchmark runs (FLAG_KEEP_SCREEN_ON).
 * - Overrides getJSBundleFile() to load `<externalFilesDir>/override.hbc` when present,
 *   allowing fast commit-to-commit bundle swaps without rebuilding the APK.
 *
 * iOS:
 * - Enables UIFileSharingEnabled / LSSupportsOpeningDocumentsInPlace so `xcrun devicectl`
 *   can push `Documents/override.hbc` and pull `Documents/bench.jsonl` on physical iPhones.
 * - Allows local HTTP networking in Release builds (ATS exception for the Mac collector).
 * - Disables idle timer (screen lock) while benchmarking.
 * - Overrides bundleURL() to load `Documents/override.hbc` when present.
 * - Adds iOS 27 UIScene lifecycle support (UIApplicationSceneManifest + SceneDelegate)
 *   if Expo prebuild's template doesn't already include it.
 */
const fs = require("fs");
const path = require("path");
const {
  withAndroidManifest,
  withDangerousMod,
  withInfoPlist,
  withMainActivity,
  withMainApplication,
  withAppDelegate,
} = require("@expo/config-plugins");

const NETWORK_SECURITY_XML = `<?xml version="1.0" encoding="utf-8"?>
<network-security-config>
  <domain-config cleartextTrafficPermitted="true">
    <domain includeSubdomains="false">127.0.0.1</domain>
    <domain includeSubdomains="false">localhost</domain>
  </domain-config>
</network-security-config>
`;

function withAndroidBench(config) {
  config = withDangerousMod(config, [
    "android",
    async (mod) => {
      const xmlDir = path.join(
        mod.modRequest.platformProjectRoot,
        "app/src/main/res/xml",
      );
      fs.mkdirSync(xmlDir, { recursive: true });
      fs.writeFileSync(
        path.join(xmlDir, "bench_network_security_config.xml"),
        NETWORK_SECURITY_XML,
      );
      return mod;
    },
  ]);

  config = withAndroidManifest(config, (mod) => {
    const app = mod.modResults.manifest.application?.[0];
    if (app) {
      app.$["android:networkSecurityConfig"] =
        "@xml/bench_network_security_config";
    }
    return mod;
  });

  config = withMainActivity(config, (mod) => {
    let contents = mod.modResults.contents;
    if (!contents.includes("WindowManager")) {
      contents = contents.replace(
        "import android.os.Bundle",
        "import android.os.Bundle\nimport android.view.WindowManager",
      );
    }
    if (!contents.includes("FLAG_KEEP_SCREEN_ON")) {
      contents = contents.replace(
        /super\.onCreate\([^\)]*\)/,
        "$&\n    window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)",
      );
    }
    mod.modResults.contents = contents;
    return mod;
  });

  config = withMainApplication(config, (mod) => {
    let contents = mod.modResults.contents;
    if (!contents.includes("import java.io.File")) {
      contents = contents.replace(
        "import android.app.Application",
        "import android.app.Application\nimport java.io.File",
      );
    }
    if (!contents.includes("override.hbc")) {
      // Expo 58 / RN 0.88 MainApplication uses DefaultReactNativeHost or ReactHost.
      // Inject getJSBundleFile() on DefaultReactNativeHost when present, and also
      // support jsBundleFilePath when using getDefaultReactHost.
      if (contents.includes("override fun getJSMainModuleName()")) {
        contents = contents.replace(
          "override fun getJSMainModuleName()",
          `override fun getJSBundleFile(): String? {
            val overrideFile = File(this@MainApplication.getExternalFilesDir(null), "override.hbc")
            return if (overrideFile.exists()) overrideFile.absolutePath else super.getJSBundleFile()
          }

          override fun getJSMainModuleName()`,
        );
      } else if (contents.includes("getDefaultReactHost(")) {
        contents = contents.replace(
          /getDefaultReactHost\(([\s\S]*?)\)/,
          (match) =>
            match.includes("jsBundleFilePath")
              ? match
              : match.replace(
                  /\)$/,
                  `,\n      jsBundleFilePath = File(applicationContext.getExternalFilesDir(null), "override.hbc").takeIf { it.exists() }?.absolutePath\n    )`,
                ),
        );
      }
    }
    mod.modResults.contents = contents;
    return mod;
  });

  return config;
}

function withIosBench(config) {
  config = withInfoPlist(config, (mod) => {
    mod.modResults.UIFileSharingEnabled = true;
    mod.modResults.LSSupportsOpeningDocumentsInPlace = true;
    mod.modResults.NSAppTransportSecurity = {
      ...(mod.modResults.NSAppTransportSecurity ?? {}),
      NSAllowsArbitraryLoads: true,
      NSAllowsLocalNetworking: true,
    };
    if (!mod.modResults.UIApplicationSceneManifest) {
      mod.modResults.UIApplicationSceneManifest = {
        UIApplicationSupportsMultipleScenes: false,
        UISceneConfigurations: {
          UIWindowSceneSessionRoleApplication: [
            {
              UISceneConfigurationName: "Default",
              UISceneDelegateClassName: "$(PRODUCT_MODULE_NAME).SceneDelegate",
            },
          ],
        },
      };
    }
    return mod;
  });

  config = withAppDelegate(config, (mod) => {
    let contents = mod.modResults.contents;

    // Keep screen awake during benchmark runs.
    if (!contents.includes("isIdleTimerDisabled")) {
      contents = contents.replace(
        "return super.application(application, didFinishLaunchingWithOptions: launchOptions)",
        "UIApplication.shared.isIdleTimerDisabled = true\n    return super.application(application, didFinishLaunchingWithOptions: launchOptions)",
      );
    }

    // Load Documents/override.hbc when pushed via `xcrun devicectl device copy to`.
    if (!contents.includes("override.hbc")) {
      contents = contents.replace(
        /override func bundleURL\(\) -> URL\? \{[\s\S]*?return Bundle\.main\.url\(forResource: "main", withExtension: "jsbundle"\)/,
        `override func bundleURL() -> URL? {
    if let docs = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask).first {
      let overrideURL = docs.appendingPathComponent("override.hbc")
      if FileManager.default.fileExists(atPath: overrideURL.path) {
        return overrideURL
      }
    }
#if DEBUG
    return RCTBundleURLProvider.sharedSettings().jsBundleURL(forBundleRoot: ".expo/.virtual-metro-entry")
#else
    return Bundle.main.url(forResource: "main", withExtension: "jsbundle")`,
      );
    }

    // iOS 27 requires UIScene / SceneDelegate if Expo's template didn't add one.
    if (!contents.includes("UIWindowSceneDelegate")) {
      const moduleMatch = contents.match(/withModuleName:\s*"([^"]+)"/);
      const moduleName = moduleMatch ? moduleMatch[1] : "main";
      contents = contents.replace(
        /\n#if os\(iOS\) \|\| os\(tvOS\)\n\s*window = UIWindow\(frame: UIScreen\.main\.bounds\)\n\s*factory\.startReactNative\([\s\S]*?#endif\n/,
        "\n",
      );
      contents += `

class SceneDelegate: UIResponder, UIWindowSceneDelegate {
  var window: UIWindow?

  func scene(
    _ scene: UIScene,
    willConnectTo session: UISceneSession,
    options connectionOptions: UIScene.ConnectionOptions
  ) {
    guard let windowScene = scene as? UIWindowScene,
          let appDelegate = UIApplication.shared.delegate as? AppDelegate else { return }
    let window = UIWindow(windowScene: windowScene)
    self.window = window
    appDelegate.window = window
    appDelegate.reactNativeFactory?.startReactNative(
      withModuleName: "${moduleName}",
      in: window,
      launchOptions: nil
    )
  }
}
`;
    }

    mod.modResults.contents = contents;
    return mod;
  });

  return config;
}

module.exports = function withBenchDevice(config) {
  config = withAndroidBench(config);
  config = withIosBench(config);
  return config;
};
