import type { ComponentType } from "react";

import {
  ScrollViewContent as NitroScrollViewContent,
  type ScrollViewContentProps,
} from "nitro-ui-renderer";

import { styled } from "../runtime/styled";

/** NitroUI's `ScrollViewContent`, taking className. */
export const ScrollViewContent: ComponentType<
  ScrollViewContentProps & { className?: string | undefined }
> = styled(NitroScrollViewContent);

export default ScrollViewContent;
