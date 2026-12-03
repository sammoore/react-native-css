/**
 * react-native-css's `styled()` and `useCssElement()` for NitroUI components.
 *
 * On React Native, className resolves to a React Native `style` that the component takes as it is.
 * NitroUI's components take `layout` (geometry) and `style` (drawing) instead, and text attributes
 * as props, so the resolved style is split (style.ts) and merged under the props given directly,
 * which win. A component's own `style` keeps NitroUI's meaning.
 *
 * The component's `kind` says which props the split fills besides `layout` and `style`: `text`
 * also sets color, fontSize, fontWeight, lineHeight, letterSpacing and textAlign; `image` also
 * sets resizeMode and the style's tintColor.
 *
 * `pressable` is what a component becomes once it has press handlers: react-native-css adds
 * `onPress`, `onPressIn` and `onPressOut` for `active:`, and on React Native a `View` with them
 * renders a `Pressable`. NitroUI's `View` has no press events, so the className-aware `View` names
 * @nitro-ui-native-components/pressable's `Pressable` here.
 */
import {
  createElement,
  useCallback,
  useLayoutEffect,
  useMemo,
  useRef,
  type ComponentType,
  type Ref,
} from "react";

import {
  mappingToConfig,
  useNativeCss,
  type Config,
} from "../../native/react/useNativeCss";
import type { StyledConfiguration } from "../../runtime.types";
import { splitStyle, type SplitStyle, type TextAttributes } from "./style";

export type NitroComponentKind = "view" | "text" | "image";

export interface NitroStyledOptions {
  /** Which NitroUI props the resolved style fills. Defaults to `view`. */
  kind?: NitroComponentKind | undefined;
  /** The component to render instead when the props include press handlers. */
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- a component of any props
  pressable?: ComponentType<any> | undefined;
}

const PRESS_HANDLERS = ["onPress", "onPressIn", "onPressOut", "onLongPress"];

/** The prop the resolved React Native style reaches the adapter through. */
const CSS_STYLE = "nitroCssStyle";

const TEXT_ATTRIBUTES = [
  "color",
  "fontSize",
  "fontWeight",
  "lineHeight",
  "letterSpacing",
  "textAlign",
] as const satisfies readonly (keyof TextAttributes)[];

/** object-fit's keywords as NitroUI's resize modes. */
const OBJECT_FIT: Partial<Record<string, string>> = {
  "cover": "cover",
  "contain": "contain",
  "fill": "stretch",
  "none": "center",
  "scale-down": "contain",
};

type AnyProps = Record<string, unknown> & { ref?: Ref<unknown> };
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- a component of any props
type AnyComponent = ComponentType<any>;
type AnyMapping = StyledConfiguration<AnyComponent>;
interface NativeView {
  setHidden?: (hidden: boolean) => void;
}

function merge(derived: object | undefined, given: unknown): unknown {
  if (!derived) return given;
  // A pressable's `layout` and `style` can be functions of its state
  if (typeof given === "function") {
    return (state: unknown) =>
      merge(derived, (given as (state: unknown) => unknown)(state));
  }
  if (!given || typeof given !== "object") return derived;
  return { ...derived, ...given };
}

function assignRef(ref: Ref<unknown> | undefined, value: unknown) {
  if (typeof ref === "function") ref(value);
  else if (ref) (ref as { current: unknown }).current = value;
}

/** The props for `base`, with the split style under the ones given directly. */
function nitroProps(
  split: SplitStyle,
  props: AnyProps,
  kind: NitroComponentKind,
): AnyProps {
  const next: AnyProps = {
    ...props,
    layout: merge(split.layout, props.layout),
    style: merge(split.style, props.style),
  };
  if (split.hidden) next.hidden = true;
  if (
    split.pointerEvents === "none" &&
    next.isUserInteractionEnabled === undefined
  ) {
    next.isUserInteractionEnabled = false;
  }
  if (kind === "text" && split.text) {
    for (const key of TEXT_ATTRIBUTES) {
      if (next[key] === undefined && split.text[key] !== undefined) {
        next[key] = split.text[key];
      }
    }
  }
  if (kind === "image") {
    // object-fit arrives as `contentFit` (the compiler's mapping for Expo Image)
    const { contentFit } = next;
    delete next.contentFit;
    if (next.resizeMode === undefined && typeof contentFit === "string") {
      next.resizeMode = OBJECT_FIT[contentFit];
    }
    if (next.resizeMode === undefined && split.resizeMode !== undefined) {
      // NitroUI has no `repeat`
      next.resizeMode =
        split.resizeMode === "repeat" ? "cover" : split.resizeMode;
    }
    if (split.tintColor !== undefined) {
      next.style = merge({ tintColor: split.tintColor }, next.style);
    }
  }
  return next;
}

function createAdapter(
  base: AnyComponent,
  kind: NitroComponentKind,
  pressable: AnyComponent | undefined,
) {
  function NitroCss(props: AnyProps) {
    const { [CSS_STYLE]: css, ref, ...rest } = props;
    const target =
      pressable && PRESS_HANDLERS.some((name) => rest[name] != null)
        ? pressable
        : base;
    const split = useMemo(
      () => splitStyle(css as Parameters<typeof splitStyle>[0]),
      [css],
    );

    // NitroUI's views have no `hidden` prop, so `display: none` hides the native view. Components
    // that take `hidden` themselves get it as a prop too.
    const node = useRef<NativeView | null>(null);
    const shown = useRef(true);
    const setRef = useCallback(
      (value: unknown) => {
        node.current = value as NativeView | null;
        assignRef(ref, value);
      },
      [ref],
    );
    useLayoutEffect(() => {
      if (shown.current === !split.hidden) return;
      shown.current = !split.hidden;
      node.current?.setHidden?.(split.hidden);
    }, [split.hidden]);

    return createElement(target, {
      ...nitroProps(split, rest, kind),
      ref: setRef,
    });
  }
  NitroCss.displayName = `NitroCss(${base.displayName ?? base.name})`;
  return NitroCss;
}

// One adapter per component, kind and pressable, so a component keeps its identity across renders
const adapters = new WeakMap<AnyComponent, Map<string, AnyComponent>>();
const pressableIds = new WeakMap<AnyComponent, number>();
let nextPressableId = 1;

function pressableId(pressable: AnyComponent | undefined): number {
  if (!pressable) return 0;
  let id = pressableIds.get(pressable);
  if (id === undefined) {
    id = nextPressableId++;
    pressableIds.set(pressable, id);
  }
  return id;
}

function adapterFor(base: AnyComponent, options: NitroStyledOptions = {}) {
  const kind = options.kind ?? "view";
  const pressable = options.pressable;
  let byOptions = adapters.get(base);
  if (!byOptions) {
    byOptions = new Map();
    adapters.set(base, byOptions);
  }
  const key = `${kind}:${pressableId(pressable)}`;
  let adapter = byOptions.get(key);
  if (!adapter) {
    adapter = createAdapter(base, kind, pressable);
    byOptions.set(key, adapter);
  }
  return adapter;
}

/** react-native-css's configs, with the `style` target routed to the adapter. */
function nitroConfigs(mapping: AnyMapping): Config[] {
  return mappingToConfig(mapping).map((config) =>
    config.target === "style" ||
    (Array.isArray(config.target) &&
      config.target.length === 1 &&
      config.target[0] === "style")
      ? { ...config, target: CSS_STYLE }
      : config,
  );
}

const defaultMapping: AnyMapping = { className: "style" };

/** `useCssElement` for a NitroUI component: className becomes its `layout`, `style` and text props. */
export function useCssElement(
  component: AnyComponent,
  props: Record<string, unknown> | null | undefined,
  mapping: AnyMapping = defaultMapping,
  options?: NitroStyledOptions,
) {
  const configs = useMemo(() => nitroConfigs(mapping), [mapping]);
  return useNativeCss(adapterFor(component, options), props, configs);
}

/**
 * Wraps a NitroUI component so it takes className, as react-native-css's `styled()` does for React
 * Native components.
 */
export function styled<P extends object>(
  component: ComponentType<P>,
  mapping: AnyMapping = defaultMapping,
  options?: NitroStyledOptions,
): ComponentType<P & { className?: string | undefined }> {
  const adapter = adapterFor(component, options);
  const configs = nitroConfigs(mapping);
  function Styled(props: P & { className?: string | undefined }) {
    return useNativeCss(adapter, props as Record<string, unknown>, configs);
  }
  Styled.displayName = `CssInterop.${component.displayName ?? component.name}`;
  return Styled;
}
