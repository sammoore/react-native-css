import type { ExpoConfig } from "expo/config";

const bundleId = process.env.BENCH_BUNDLE_ID ?? "com.nativewind.rncssbench";

const config: ExpoConfig = {
  name: "RNCssBench",
  slug: "rncss-bench",
  version: "1.0.0",
  scheme: "rncssbench",
  orientation: "portrait",
  userInterfaceStyle: "automatic",
  ios: {
    bundleIdentifier: bundleId,
    supportsTablet: false,
  },
  android: {
    package: bundleId,
  },
  plugins: ["./plugins/withBenchDevice"],
};

export default config;
