/**
 * Compile-time assertions that the root, native and web entries export the
 * runtime API with one type, and that anything else both planes export agrees
 * too. TypeScript resolves the root entry to the web plane, so its types are
 * the ones every consumer type-checks a native call against.
 */
import type { RuntimeApi } from "../runtime.types";

type RootApi = typeof import("react-native-css");
type NativeApi = typeof import("react-native-css/native");
type WebApi = typeof import("react-native-css/web");

type Equal<X, Y> = [X] extends [Y] ? ([Y] extends [X] ? true : false) : false;
type Expect<T extends true> = T;

// vars() is deprecated and kept as each platform typed it (a string record on
// web, a ViewStyle on native), so changing either would break callers
type SharedExport = Exclude<Extract<keyof WebApi, keyof NativeApi>, "vars">;

type DivergentExports = {
  [Name in SharedExport as Equal<WebApi[Name], NativeApi[Name]> extends true
    ? never
    : Name]: [web: WebApi[Name], native: NativeApi[Name]];
};

export type Parity = [
  Expect<Equal<Pick<RootApi, keyof RuntimeApi>, RuntimeApi>>,
  Expect<Equal<Pick<WebApi, keyof RuntimeApi>, RuntimeApi>>,
  Expect<Equal<Pick<NativeApi, keyof RuntimeApi>, RuntimeApi>>,
  Expect<Equal<keyof DivergentExports, never>>,
];
