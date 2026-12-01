import { useEffect, useState } from "react";
import { SafeAreaView, ScrollView, StyleSheet, Text, View } from "react-native";

import { readBenchConfig, type BenchRunConfig } from "./src/config";
import { BenchRunner, type BenchRunProgress } from "./src/runner";

export default function App() {
  const [config, setConfig] = useState<BenchRunConfig | null>(null);
  const [progress, setProgress] = useState<BenchRunProgress>({
    status: "idle",
    currentScenario: "Reading launch config...",
    completed: 0,
    total: 0,
    failures: [],
    summaryLines: [],
  });

  useEffect(() => {
    let active = true;
    void readBenchConfig().then((cfg) => {
      if (active) setConfig(cfg);
    });
    return () => {
      active = false;
    };
  }, []);

  return (
    <SafeAreaView style={styles.root}>
      <View style={styles.banner}>
        <Text style={styles.title}>
          RNCssBench ({progress.status}) {progress.completed}/{progress.total}
        </Text>
        <Text style={styles.subtitle} numberOfLines={2}>
          {progress.currentScenario}
        </Text>
        {progress.failures.length > 0 && (
          <Text style={styles.error}>
            Failures: {progress.failures.join(" | ")}
          </Text>
        )}
      </View>

      {progress.status === "done" || progress.status === "error" ? (
        <ScrollView style={styles.summary}>
          {progress.summaryLines.map((line, i) => (
            <Text key={i} style={styles.line}>
              {line}
            </Text>
          ))}
          {progress.resultsPath ? (
            <Text style={styles.path}>Saved: {progress.resultsPath}</Text>
          ) : null}
        </ScrollView>
      ) : null}

      {config ? (
        <BenchRunner config={config} onProgress={setProgress} />
      ) : null}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: "#ffffff",
  },
  banner: {
    paddingHorizontal: 12,
    paddingVertical: 8,
    backgroundColor: "#f3f4f6",
    borderBottomWidth: 1,
    borderBottomColor: "#e5e7eb",
  },
  title: {
    fontSize: 14,
    fontWeight: "700",
    color: "#111827",
  },
  subtitle: {
    fontSize: 12,
    color: "#4b5563",
    marginTop: 2,
  },
  error: {
    fontSize: 11,
    color: "#dc2626",
    marginTop: 4,
  },
  summary: {
    maxHeight: 260,
    paddingHorizontal: 12,
    paddingVertical: 6,
  },
  line: {
    fontSize: 11,
    color: "#1f2937",
    fontFamily: "Courier",
  },
  path: {
    fontSize: 10,
    color: "#6b7280",
    marginTop: 6,
  },
});
