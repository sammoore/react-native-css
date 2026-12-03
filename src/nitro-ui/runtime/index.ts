/**
 * react-native-css's runtime for NitroUI components: `styled()` and `useCssElement()` turn
 * className into NitroUI's `layout`, `style` and text props. The rest of the runtime (variables,
 * color scheme, StyleCollection) is react-native-css's own, from `react-native-css`.
 */
export {
  styled,
  useCssElement,
  type NitroComponentKind,
  type NitroStyledOptions,
} from "./styled";
export {
  flattenStyle,
  splitStyle,
  type NitroLayoutProps,
  type SplitStyle,
  type TextAttributes,
} from "./style";
