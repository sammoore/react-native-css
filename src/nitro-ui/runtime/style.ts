/**
 * Splits a React Native style, which react-native-css resolves className to, into NitroUI's
 * `layout` (geometry), `style` (drawing) and text props. NitroUI throws on values it doesn't take,
 * so anything without an equivalent is dropped, with a one-time warning in development.
 *
 * Also `react-native-css/nitro-ui/style`, which imports nothing of react-native-css's runtime, so a
 * `react-native` implementation on NitroUI can use it without an import cycle.
 */
import type {
  DimensionValue,
  ImageStyle,
  StyleProp,
  TextStyle,
  ViewStyle,
} from "react-native";

import type {
  Corner,
  FontWeight,
  SharedStyleProps,
  ViewProps,
} from "nitro-ui-renderer";

import { warnOnce } from "./dev";

type AnyStyle = ViewStyle & TextStyle & ImageStyle;
type Mutable<T> = { -readonly [K in keyof T]: T[K] };
// react-native-css resolves transforms to plain numbers and angle strings
type TransformEntry = Partial<
  Record<"translateX" | "translateY" | "scale" | "scaleX" | "scaleY", number> &
    Record<"rotate" | "rotateZ", string | number>
>;
type FontWeightValue = NonNullable<TextStyle["fontWeight"]>;

export type NitroLayoutProps = NonNullable<ViewProps["layout"]>;

export interface TextAttributes {
  color?: string | number | undefined;
  fontSize?: number;
  fontWeight?: FontWeight;
  lineHeight?: number;
  /** NitroUI's `letterSpacing` (after 0.3.0; earlier versions ignore it). */
  letterSpacing?: number;
  textAlign?: "start" | "center" | "end" | "justify" | undefined;
}

export interface SplitStyle {
  layout: NitroLayoutProps | undefined;
  /** Drawing props. Only plain colours, so it fits every NitroUI view, not just `View`. */
  style: SharedStyleProps | undefined;
  text: TextAttributes | undefined;
  tintColor: string | number | undefined;
  resizeMode: ImageStyle["resizeMode"];
  /** `display: 'none'`. */
  hidden: boolean;
  /** `pointerEvents` given in the style. */
  pointerEvents: ViewStyle["pointerEvents"];
}

/** Merges a nested style array into one object, later entries winning, like StyleSheet.flatten. */
export function flattenStyle<T extends object>(
  style: StyleProp<T>,
): T | undefined {
  if (!style) return undefined;
  if (!Array.isArray(style)) return style;
  let result: T | undefined;
  for (const entry of style as readonly StyleProp<T>[]) {
    const flat = flattenStyle(entry);
    if (flat) {
      result = result
        ? Object.assign(result, flat)
        : Object.assign({} as T, flat);
    }
  }
  return result;
}

const LAYOUT_KEYS = new Set<string>([
  "position",
  "top",
  "right",
  "bottom",
  "left",
  "flex",
  "flexDirection",
  "flexWrap",
  "flexGrow",
  "flexShrink",
  "gap",
  "rowGap",
  "columnGap",
  "justifyContent",
  "alignItems",
  "alignSelf",
  "width",
  "height",
  "minWidth",
  "maxWidth",
  "minHeight",
  "maxHeight",
  "margin",
  "marginTop",
  "marginRight",
  "marginBottom",
  "marginLeft",
  "marginHorizontal",
  "marginVertical",
  "padding",
  "paddingTop",
  "paddingRight",
  "paddingBottom",
  "paddingLeft",
  "paddingHorizontal",
  "paddingVertical",
  "overflow",
  "borderWidth",
]);

// Logical edges, resolved for left-to-right layouts.
const LOGICAL_KEYS: Record<string, string> = {
  start: "left",
  end: "right",
  marginStart: "marginLeft",
  marginEnd: "marginRight",
  paddingStart: "paddingLeft",
  paddingEnd: "paddingRight",
};

const MARGIN_KEYS = new Set([
  "margin",
  "marginTop",
  "marginRight",
  "marginBottom",
  "marginLeft",
  "marginHorizontal",
  "marginVertical",
]);

// Keys that have no NitroUI equivalent and are dropped without a warning, because they are
// either defaults or purely advisory.
const SILENT_KEYS = new Set([
  "direction",
  "borderStyle",
  "textAlignVertical",
  "alignContent",
]);

const CORNER_KEYS = [
  ["borderTopLeftRadius", "topLeft"],
  ["borderTopRightRadius", "topRight"],
  ["borderBottomLeftRadius", "bottomLeft"],
  ["borderBottomRightRadius", "bottomRight"],
] as const;

// Layout keys whose values are keywords, not lengths. They pass through as they are: NitroUI takes
// the same keywords as React Native for these.
const KEYWORD_KEYS = new Set([
  "position",
  "flexDirection",
  "flexWrap",
  "justifyContent",
  "alignItems",
  "alignSelf",
  "overflow",
]);

function layoutValue(key: string, value: DimensionValue): unknown {
  if (value === null) return undefined;
  if (KEYWORD_KEYS.has(key)) return value;
  if (value === "auto") return MARGIN_KEYS.has(key) ? "auto" : undefined;
  // NitroUI throws on any other string that isn't a percentage (react-native-css can emit
  // values like maxWidth: 'none'), so drop it rather than crash.
  if (typeof value === "string" && !/^-?\d*\.?\d+%$/.test(value)) {
    warnOnce(
      `layout:${key}:${value}`,
      `${key}: '${value}' is not supported on NitroUI and is ignored.`,
    );
    return undefined;
  }
  return value;
}

/** NitroUI takes a number or a CSS colour string. Anything else (a PlatformColor object) throws. */
function colorValue(key: string, value: unknown): string | number | undefined {
  if (typeof value === "string" || typeof value === "number") return value;
  warnOnce(
    `color:${key}`,
    `${key} must be a colour string or number on NitroUI; PlatformColor and other objects are ignored.`,
  );
  return undefined;
}

function parseAspectRatio(value: number | string): number | undefined {
  if (typeof value === "number") return value;
  const [a, b] = value.split("/").map((part) => Number(part.trim()));
  if (a === undefined || Number.isNaN(a)) return undefined;
  return b === undefined ? a : a / b;
}

function parseAngle(value: string | number): number {
  if (typeof value === "number") return value;
  const number = parseFloat(value);
  return value.trim().endsWith("rad") ? (number * 180) / Math.PI : number;
}

function applyTransform(
  style: Mutable<SharedStyleProps>,
  transform: readonly TransformEntry[],
) {
  for (const entry of transform) {
    if (entry.translateX !== undefined) style.translateX = entry.translateX;
    else if (entry.translateY !== undefined)
      style.translateY = entry.translateY;
    else if (entry.scale !== undefined) style.scale = entry.scale;
    else if (entry.scaleX !== undefined) style.scaleX = entry.scaleX;
    else if (entry.scaleY !== undefined) style.scaleY = entry.scaleY;
    else if (entry.rotate !== undefined)
      style.rotate = parseAngle(entry.rotate);
    else if (entry.rotateZ !== undefined)
      style.rotate = parseAngle(entry.rotateZ);
    else
      warnOnce(
        `transform:${Object.keys(entry)[0]}`,
        `transform ${Object.keys(entry)[0]} is not supported and is ignored.`,
      );
  }
}

const FONT_WEIGHTS: Record<string, FontWeight> = {
  "normal": "regular",
  "regular": "regular",
  "ultralight": "regular",
  "thin": "regular",
  "light": "regular",
  "100": "regular",
  "200": "regular",
  "300": "regular",
  "400": "regular",
  "medium": "medium",
  "500": "medium",
  "semibold": "semibold",
  "600": "semibold",
  "bold": "bold",
  "condensedBold": "bold",
  "heavy": "bold",
  "black": "bold",
  "700": "bold",
  "800": "bold",
  "900": "bold",
};

function fontWeight(value: FontWeightValue): FontWeight {
  return FONT_WEIGHTS[String(value)] ?? "regular";
}

function textAlign(
  value: NonNullable<TextStyle["textAlign"]>,
): TextAttributes["textAlign"] {
  switch (value) {
    case "left":
      return "start";
    case "right":
      return "end";
    case "center":
    case "justify":
      return value;
    default:
      return undefined;
  }
}

function applyCorners(style: Mutable<SharedStyleProps>, source: AnyStyle) {
  // react-native-css resolves radii to numbers
  const base = source.borderRadius as number | undefined;
  const hasCornerKeys = CORNER_KEYS.some(([key]) => source[key] !== undefined);
  if (!hasCornerKeys) {
    if (base !== undefined) style.cornerRadius = base;
    return;
  }
  const corners: Corner[] = [];
  let radius = 0;
  let uniform = true;
  for (const [key, corner] of CORNER_KEYS) {
    const value = (source[key] as number | undefined) ?? base ?? 0;
    if (value <= 0) continue;
    if (radius !== 0 && value !== radius) uniform = false;
    radius = Math.max(radius, value);
    corners.push(corner);
  }
  if (!uniform) {
    warnOnce(
      "borderRadius:mixed",
      "Corners with different radii are not supported. The largest radius is used for every rounded corner.",
    );
  }
  style.cornerRadius = radius;
  style.maskedCorners = corners;
}

/** Splits a React Native style. Unsupported keys are dropped with a one-time warning in development. */
export function splitStyle(styleProp: StyleProp<AnyStyle>): SplitStyle {
  const source = flattenStyle(styleProp);
  const result: SplitStyle = {
    layout: undefined,
    style: undefined,
    text: undefined,
    tintColor: undefined,
    resizeMode: undefined,
    hidden: false,
    pointerEvents: undefined,
  };
  if (!source) return result;

  const layout: Record<string, unknown> = {};
  const style: Mutable<SharedStyleProps> = {};
  const text: TextAttributes = {};
  let hasLayout = false;
  let hasStyle = false;
  let hasText = false;

  for (const key in source) {
    const value = (source as Record<string, unknown>)[key];
    if (value === undefined) continue;

    if (LAYOUT_KEYS.has(key) || key in LOGICAL_KEYS) {
      const layoutKey = LOGICAL_KEYS[key] ?? key;
      const resolved = layoutValue(layoutKey, value as DimensionValue);
      if (resolved !== undefined) {
        layout[layoutKey] = resolved;
        hasLayout = true;
      }
      continue;
    }

    switch (key) {
      case "flexBasis": {
        // NitroUI has no flexBasis. A numeric 0 with flexGrow is its `flex` shorthand (grow with a zero
        // basis). Tailwind's flex-1 gives '0%', which against an indefinite size (a scroll view's
        // content) resolves to auto in Yoga, so it's left out: that keeps those views from collapsing,
        // at the cost of distributing space by content size among siblings in a sized container.
        const grow = (source as Record<string, unknown>).flexGrow as
          | number
          | undefined;
        if (value === 0 && grow !== undefined && grow > 0) {
          layout.flex = grow;
          hasLayout = true;
        } else if (value !== "0%" && value !== "auto") {
          warnOnce(
            "flexBasis",
            `style.flexBasis ${JSON.stringify(value)} is not supported on NitroUI and is ignored.`,
          );
        }
        break;
      }
      case "inset": {
        const resolved = layoutValue(key, value as DimensionValue);
        if (resolved !== undefined) {
          for (const edge of ["top", "right", "bottom", "left"])
            layout[edge] ??= resolved;
          hasLayout = true;
        }
        break;
      }
      case "aspectRatio": {
        const ratio = parseAspectRatio(value as number | string);
        if (ratio !== undefined) {
          layout.aspectRatio = ratio;
          hasLayout = true;
        }
        break;
      }
      case "backgroundColor":
        style.background = colorValue("backgroundColor", value);
        hasStyle = true;
        break;
      case "borderColor":
        style.borderColor = colorValue("borderColor", value);
        hasStyle = true;
        break;
      case "opacity":
        style.opacity = value as number;
        hasStyle = true;
        break;
      case "borderCurve":
        style.cornerCurve = value as SharedStyleProps["cornerCurve"];
        hasStyle = true;
        break;
      case "borderRadius":
      case "borderTopLeftRadius":
      case "borderTopRightRadius":
      case "borderBottomLeftRadius":
      case "borderBottomRightRadius":
        hasStyle = true; // applied once, after the loop
        break;
      case "transform":
        applyTransform(style, value as readonly TransformEntry[]);
        hasStyle = true;
        break;
      case "color":
        text.color = colorValue("color", value);
        hasText = true;
        break;
      case "fontSize":
        text.fontSize = value as number;
        hasText = true;
        break;
      case "fontWeight":
        text.fontWeight = fontWeight(value as FontWeightValue);
        hasText = true;
        break;
      case "letterSpacing":
        text.letterSpacing = value as number;
        hasText = true;
        break;
      case "lineHeight":
        text.lineHeight = value as number;
        hasText = true;
        break;
      case "textAlign":
        text.textAlign = textAlign(
          value as NonNullable<TextStyle["textAlign"]>,
        );
        hasText = true;
        break;
      case "tintColor":
        result.tintColor = colorValue("tintColor", value);
        break;
      case "resizeMode":
        result.resizeMode = value as ImageStyle["resizeMode"];
        break;
      case "display":
        result.hidden = value === "none";
        break;
      case "pointerEvents":
        result.pointerEvents = value as ViewStyle["pointerEvents"];
        break;
      default:
        if (!SILENT_KEYS.has(key)) {
          warnOnce(
            `style:${key}`,
            `style.${key} is not supported on NitroUI and is ignored.`,
          );
        }
    }
  }

  applyCorners(style, source);

  // Values dropped above (an unsupported colour, say) leave no key behind.
  if (hasLayout && hasValues(layout))
    result.layout = layout as NitroLayoutProps;
  if (hasStyle && hasValues(style)) result.style = style;
  if (hasText && hasValues(text)) result.text = text;
  return result;
}

function hasValues(object: object): boolean {
  const record = object as Record<string, unknown>;
  let any = false;
  for (const key in record) {
    if (record[key] === undefined) {
      // The key is a property of this plain object, which the caller owns
      // eslint-disable-next-line @typescript-eslint/no-dynamic-delete
      delete record[key];
    } else any = true;
  }
  return any;
}
