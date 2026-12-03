import type { ComponentType } from "react";

import { View as NitroView, type ViewProps } from "nitro-ui-renderer";

import { styled } from "../runtime/styled";

/** NitroUI's `View`, taking className. */
export const View: ComponentType<
  ViewProps & { className?: string | undefined }
> = styled(NitroView);

export default View;
