import { NitroModules, type HybridObject } from "react-native-nitro-modules";

export interface BenchNativeMemory {
  /** OS physical memory footprint in bytes (iOS: phys_footprint; Android: VmRSS). */
  osFootprintBytes: number;
  /** OS peak footprint in bytes (iOS: ledger_phys_footprint_peak; Android: VmHWM). */
  osPeakFootprintBytes: number;
}

interface NativeBenchHybrid extends HybridObject {
  collectGarbage(): void;
  getMonotonicMs(): number;
  getProcessStartMs(): number;
  getOsFootprintBytes(): number;
  getOsPeakFootprintBytes(): number;
  getThermalState(): string;
  getResultsDir(): string;
  writeResultsFile(filename: string, content: string): string;
}

type NativeBenchConstructor = {
  new (): NativeBenchHybrid;
  readonly prototype: NativeBenchHybrid;
};

let instance: NativeBenchHybrid | null = null;

function getNative(): NativeBenchHybrid | null {
  if (instance) return instance;
  if (!NitroModules.hasHybridClass("BenchNative")) return null;
  const BenchNativeClass =
    NitroModules.getHybridClass<NativeBenchConstructor>("BenchNative");
  instance = new BenchNativeClass();
  return instance;
}

export const BenchNative = {
  get available(): boolean {
    return getNative() !== null;
  },
  get buildType(): "debug" | "release" {
    return NitroModules.buildType;
  },
  collectGarbage(): boolean {
    const n = getNative();
    if (!n) return false;
    n.collectGarbage();
    return true;
  },
  getMonotonicMs(): number {
    const n = getNative();
    return n ? n.getMonotonicMs() : performance.now();
  },
  getProcessStartMs(): number {
    const n = getNative();
    return n ? n.getProcessStartMs() : 0;
  },
  getProcessMemory(): BenchNativeMemory | null {
    const n = getNative();
    if (!n) return null;
    return {
      osFootprintBytes: n.getOsFootprintBytes(),
      osPeakFootprintBytes: n.getOsPeakFootprintBytes(),
    };
  },
  getThermalState(): string {
    const n = getNative();
    return n ? n.getThermalState() : "unknown";
  },
  getResultsDir(): string {
    const n = getNative();
    return n ? n.getResultsDir() : "";
  },
  writeResultsFile(filename: string, content: string): string {
    const n = getNative();
    if (!n) throw new Error("BenchNative Nitro module is not registered");
    return n.writeResultsFile(filename, content);
  },
};
