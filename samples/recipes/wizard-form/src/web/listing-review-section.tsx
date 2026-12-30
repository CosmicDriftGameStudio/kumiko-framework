// #region review-section
import { type ExtensionSectionProps, useTranslation } from "@cosmicdrift/kumiko-renderer";
import { DetailList } from "@cosmicdrift/kumiko-renderer/web";
import type { ReactNode } from "react";

// Registered under the `__component` name the feature's review section
// points at (see feature.ts) — never imported by feature.ts itself, the
// string name is the only link so the server file stays free of the
// renderer/web graph.
export function ListingReviewSection({ values }: ExtensionSectionProps): ReactNode {
  const translate = useTranslation();
  // The form shows option labels, so the review must not fall back to the stored keys.
  const optionLabel = (field: "category" | "condition"): string => {
    const value = values?.[field];
    return value ? translate(`listings:entity:listing:field:${field}:option:${value}`) : "";
  };
  return (
    <DetailList
      testId="listing-review"
      rows={[
        { label: "Title", value: String(values?.["title"] ?? "") },
        { label: "Category", value: optionLabel("category") },
        { label: "Price", value: String(values?.["price"] ?? "") },
        { label: "Condition", value: optionLabel("condition") },
      ]}
    />
  );
}
// #endregion review-section
