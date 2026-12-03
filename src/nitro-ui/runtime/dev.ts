const warned = new Set<string>();

declare const __DEV__: boolean | undefined;

/** Logs a development warning once per key. */
export function warnOnce(key: string, message: string): void {
  if (typeof __DEV__ !== "undefined" && !__DEV__) return;
  if (warned.has(key)) return;
  warned.add(key);
  console.warn(`[react-native-css/nitro-ui] ${message}`);
}
