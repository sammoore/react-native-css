import type { ComponentType } from "react";

import { Text as NitroText, type TextProps } from "nitro-ui-renderer";

import { styled } from "../runtime/styled";

/** NitroUI's `Text`, taking className. */
export const Text: ComponentType<
  TextProps & { className?: string | undefined }
> = styled(NitroText, undefined, { kind: "text" });

export default Text;
