import type { ComponentType } from "react";

import {
  TextInput as NitroTextInput,
  type TextInputProps,
} from "nitro-ui-renderer";

import { styled } from "../runtime/styled";

/** NitroUI's `TextInput`, taking className. */
export const TextInput: ComponentType<
  TextInputProps & { className?: string | undefined }
> = styled(NitroTextInput);

export default TextInput;
