import type { ComponentType } from "react";

import { Image as NitroImage, type ImageProps } from "nitro-ui-renderer";

import { styled } from "../runtime/styled";

/** NitroUI's `Image`, taking className. */
export const Image: ComponentType<
  ImageProps & { className?: string | undefined }
> = styled(NitroImage, undefined, { kind: "image" });

export default Image;
