import type { ComponentType } from "react";

import {
  Pressable as NitroPressable,
  type PressableProps,
} from "@nitro-ui-native-components/pressable";

import { styled } from "../runtime/styled";

/**
 * React Native's `Pressable` on NitroUI (@nitro-ui-native-components/pressable), taking className.
 * `active:` follows its press-in and press-out, as on React Native.
 */
export const Pressable: ComponentType<
  PressableProps & { className?: string | undefined }
> = styled(NitroPressable);

export default Pressable;
