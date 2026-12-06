import type { ReactNode } from "react";
import type { ModalProps } from "../primitives.tsx";
import { ScreenTitleContext } from "./screen-title-context.ts";
import { NativeSheet } from "./sheet.tsx";

// The sheet title already names the content, so a form inside leaves its own heading out.
export function NativeModal({
  open,
  onOpenChange,
  title,
  children,
  testId,
}: ModalProps): ReactNode {
  return (
    <NativeSheet visible={open} title={title} onClose={() => onOpenChange(false)} testID={testId}>
      <ScreenTitleContext value={title}>{children}</ScreenTitleContext>
    </NativeSheet>
  );
}
