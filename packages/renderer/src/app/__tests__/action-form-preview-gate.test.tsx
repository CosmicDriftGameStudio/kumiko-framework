// A preview query can show a banner and lock the submit with a reason.

import { describe, expect, test } from "bun:test";
import type { ActionFormPreview } from "@cosmicdrift/kumiko-framework/ui-types";
import { waitFor } from "@testing-library/react";
import { DispatcherProvider } from "../../context/dispatcher-context.tsx";
import { createMockDispatcher, render } from "../../web/__tests__/test-utils.tsx";
import { ActionFormPreviewPanel, type PreviewSubmitGate } from "../action-form-preview.tsx";

const preview: ActionFormPreview = {
  query: "shop:query:draft",
  facts: [{ field: "total", label: "k.total" }],
  bannerField: "banner",
  submitDisabledField: "blocked",
  submitDisabledReasonField: "blockedReason",
};

describe("ActionFormPreviewPanel banner and submit gate", () => {
  test("shows the translated banner and reports the submit lock with its reason", async () => {
    const dispatcher = createMockDispatcher({
      query: async () => ({
        isSuccess: true,
        data: {
          total: 5,
          banner: { tone: "warn", text: "Fallback", i18nKey: "k.banner", params: { days: 3 } },
          blocked: true,
          blockedReason: "k.reason",
        },
      }),
    });
    const gates: (PreviewSubmitGate | undefined)[] = [];
    const { findByTestId } = render(
      <DispatcherProvider dispatcher={dispatcher}>
        <ActionFormPreviewPanel
          preview={preview}
          fields={{}}
          values={{}}
          translate={(key, params) =>
            key === "k.banner" ? `Ends in ${params?.["days"]} days` : key
          }
          locale="en-US"
          onSubmitGate={(gate) => gates.push(gate)}
        />
      </DispatcherProvider>,
    );

    const banner = await findByTestId("action-form-preview-banner");
    expect(banner.textContent).toContain("Ends in 3 days");
    await waitFor(() => expect(gates.at(-1)).toEqual({ blocked: true, reason: "k.reason" }));
  });
});
