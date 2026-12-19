import { usePrimitives, useTranslation } from "@cosmicdrift/kumiko-renderer";
import { isPlainObject, propertyOf } from "@cosmicdrift/kumiko-types/type-guards";
import type { ReactNode } from "react";

export type SectionStatus =
  | { kind: "idle" }
  | { kind: "submitting" }
  | { kind: "success"; messageKey: string }
  | {
      kind: "error";
      messageKey: string;
      messageParams?: Readonly<Record<string, unknown>> | undefined;
    };

// Dispatcher failures carry an i18nKey only when the handler sets one: boundary read with a fallback.
export function failureStatus(error: unknown, fallbackKey: string): SectionStatus {
  const key = propertyOf(error, "i18nKey");
  if (typeof key !== "string") return { kind: "error", messageKey: fallbackKey };
  const params = propertyOf(error, "i18nParams");
  return {
    kind: "error",
    messageKey: key,
    ...(isPlainObject(params) && { messageParams: params }),
  };
}

export function StatusBanner({ status }: { readonly status: SectionStatus }): ReactNode {
  const t = useTranslation();
  const { Banner } = usePrimitives();
  if (status.kind === "success") {
    return <Banner variant="info">{t(status.messageKey)}</Banner>;
  }
  if (status.kind === "error") {
    return <Banner variant="error">{t(status.messageKey, status.messageParams)}</Banner>;
  }
  return null;
}
