import { isStyleDescriptorArray } from "react-native-css/utilities";

import type { StyleFunctionResolver } from "../resolve";

export const gradientPosition: StyleFunctionResolver = (
  resolveValue,
  value,
) => {
  const position = resolveValue(value[2]);
  return typeof position === "number" ? `${position}px` : position;
};

export const colorStop: StyleFunctionResolver = (resolveValue, value) => {
  const args = resolveValue(value[2]);
  if (!Array.isArray(args)) return args;
  const [color, position] = args as unknown[];
  if (typeof color !== "string") return;
  if (position === undefined) return color;
  if (typeof position !== "number" && typeof position !== "string") return;
  return `${color} ${typeof position === "number" ? `${position}px` : position}`;
};

export const join: StyleFunctionResolver = (resolveValue, value) => {
  const args = value[2];

  if (!isStyleDescriptorArray(args)) {
    return resolveValue(args);
  }

  const array: unknown = resolveValue(args[0]);
  const separator: unknown = resolveValue(args[1]) ?? ",";

  if (!Array.isArray(array)) {
    return array;
  }

  if (!separator || typeof separator !== "string") {
    return array.join();
  }

  return array.join(separator);
};

// React Native and Reanimated take a number or a "w / h" string, and Reanimated throws on anything else
export const aspectRatio: StyleFunctionResolver = (resolveValue, value) => {
  const resolved = resolveValue(value[2]);
  const list = Array.isArray(resolved) ? resolved.join(" ") : resolved;
  if (typeof list !== "string") return list;
  // As in parseAspectRatio, `auto` leaves the ratio beside it, and alone it removes an earlier one
  const ratio = list.replace(/\bauto\b/gi, "").trim();
  // A slash at either end had a var() without a value beside it
  return ratio === "" || /^\/|\/$/.test(ratio) ? null : ratio;
};
