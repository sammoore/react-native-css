import type { ComponentType } from "react";

import {
  ScrollView as NitroScrollView,
  type ScrollViewProps,
} from "nitro-ui-renderer";

import { styled } from "../runtime/styled";

/** NitroUI's `ScrollView`, taking className. */
export const ScrollView: ComponentType<
  ScrollViewProps & { className?: string | undefined }
> = styled(NitroScrollView);

export default ScrollView;
