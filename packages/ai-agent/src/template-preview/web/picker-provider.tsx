import {
  type PreviewRecordPicker,
  PreviewRecordPickerProvider,
} from "@cosmicdrift/kumiko-document-designer/web";
import { useTranslation } from "@cosmicdrift/kumiko-renderer";
import { type ReactNode, useMemo } from "react";
import { TemplateRecordPreviewKeys } from "../constants.ts";
import { TemplateRecordPicker } from "./record-picker.tsx";

export function useTemplateRecordPicker(): PreviewRecordPicker {
  const t = useTranslation();
  return useMemo(
    () => ({
      label: t(TemplateRecordPreviewKeys.pick),
      renderPicker: (props) => <TemplateRecordPicker {...props} />,
    }),
    [t],
  );
}

export function TemplateRecordPickerProvider({ children }: { readonly children: ReactNode }) {
  return (
    <PreviewRecordPickerProvider value={useTemplateRecordPicker()}>
      {children}
    </PreviewRecordPickerProvider>
  );
}
