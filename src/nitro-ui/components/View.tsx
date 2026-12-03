import type { ComponentType } from "react";

import { View as NitroView, type ViewProps } from "nitro-ui-renderer";

import { styled } from "../runtime/styled";
import { Pressable } from "./Pressable";

/**
 * NitroUI's `View`, taking className. NitroUI's `View` has no press events, so with press handlers
 * (`active:` adds them) it renders the className-aware `Pressable`, as react-native-css makes a
 * React Native `View` with `onPress` a `Pressable`.
 */
export const View: ComponentType<
  ViewProps & { className?: string | undefined }
> = styled(NitroView, undefined, { pressable: Pressable });

export default View;
