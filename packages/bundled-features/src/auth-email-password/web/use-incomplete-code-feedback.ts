import type { FieldIssue } from "@cosmicdrift/kumiko-framework/errors";
import { useState } from "react";

export type IncompleteCodeFeedback = {
  /** Undefined while there is nothing to show, so it can be passed straight to `Field`. */
  readonly issues: readonly FieldIssue[] | undefined;
  /** Bumped on every rejected submit; `Form` moves focus to the invalid control. */
  readonly focusKey: number;
  readonly report: () => void;
  readonly clear: () => void;
};

// Primary buttons stay enabled while the code is incomplete; the submit explains what is missing instead.
export function useIncompleteCodeFeedback(i18nKey: string): IncompleteCodeFeedback {
  const [reported, setReported] = useState(false);
  const [focusKey, setFocusKey] = useState(0);
  return {
    issues: reported ? [{ path: "code", code: "incomplete", i18nKey }] : undefined,
    focusKey,
    report: () => {
      setReported(true);
      setFocusKey((key) => key + 1);
    },
    clear: () => setReported(false),
  };
}
