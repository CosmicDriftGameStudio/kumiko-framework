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
    await waitFor(() => expect(gates.at(-1)).toEqual({ reason: "k.reason" }));
  });

  test("a concealed preview shows nothing but still locks the submit", async () => {
    const dispatcher = createMockDispatcher({
      query: async () => ({
        isSuccess: true,
        data: {
          total: 5,
          banner: { tone: "warn", text: "Skipped" },
          blocked: true,
          blockedReason: "k.reason",
        },
      }),
    });
    const gates: (PreviewSubmitGate | undefined)[] = [];
    const { queryByTestId, container } = render(
      <DispatcherProvider dispatcher={dispatcher}>
        <ActionFormPreviewPanel
          preview={preview}
          fields={{}}
          values={{}}
          translate={(key) => key}
          locale="en-US"
          onSubmitGate={(gate) => gates.push(gate)}
          concealed
        />
      </DispatcherProvider>,
    );

    await waitFor(() => expect(gates.at(-1)).toEqual({ reason: "k.reason" }));
    expect(queryByTestId("action-form-preview-banner")).toBeNull();
    expect(container.textContent).not.toContain("Skipped");
  });

  test("a reload request asks the query again and locks the submit until that answer arrives", async () => {
    let calls = 0;
    let releaseReload: (() => void) | undefined;
    const dispatcher = createMockDispatcher({
      query: async () => {
        calls += 1;
        if (calls === 2) {
          await new Promise<void>((resolve) => {
            releaseReload = resolve;
          });
        }
        return { isSuccess: true, data: { total: 1, blocked: false } };
      },
    });
    const gates: (PreviewSubmitGate | undefined)[] = [];
    const tree = (reloadCount: number) => (
      <DispatcherProvider dispatcher={dispatcher}>
        <ActionFormPreviewPanel
          preview={preview}
          fields={{}}
          values={{}}
          translate={(key) => key}
          locale="en-US"
          onSubmitGate={(gate) => gates.push(gate)}
          reloadCount={reloadCount}
        />
      </DispatcherProvider>
    );
    const { rerender } = render(tree(0));
    await waitFor(() => expect(gates.at(-1)).toBeUndefined());
    expect(calls).toBe(1);

    rerender(tree(1));

    await waitFor(() => expect(releaseReload).toBeDefined());
    expect(calls).toBe(2);
    expect(gates.at(-1)).toEqual({});

    releaseReload?.();
    await waitFor(() => expect(gates.at(-1)).toBeUndefined());
  });

  test("locks the submit from the moment a value changes until the answer for the new value arrives", async () => {
    let releaseSecondAnswer: (() => void) | undefined;
    const dispatcher = createMockDispatcher({
      query: async (_type: string, payload: unknown) => {
        const { amount } = payload as { amount: string };
        if (amount === "2") {
          await new Promise<void>((resolve) => {
            releaseSecondAnswer = resolve;
          });
          return { isSuccess: true, data: { total: 2, blocked: true, blockedReason: "k.reason" } };
        }
        return { isSuccess: true, data: { total: 1, blocked: false } };
      },
    });
    const gates: (PreviewSubmitGate | undefined)[] = [];
    const tree = (amount: string) => (
      <DispatcherProvider dispatcher={dispatcher}>
        <ActionFormPreviewPanel
          preview={{ ...preview, fields: ["amount"] }}
          fields={{}}
          values={{ amount }}
          translate={(key) => key}
          locale="en-US"
          onSubmitGate={(gate) => gates.push(gate)}
        />
      </DispatcherProvider>
    );
    const { rerender } = render(tree("1"));
    await waitFor(() => expect(gates.at(-1)).toBeUndefined());

    rerender(tree("2"));

    // Debounce window and in-flight request: the old answer (not blocked) must not unlock.
    await waitFor(() => expect(gates.at(-1)).toEqual({}));
    await waitFor(() => expect(releaseSecondAnswer).toBeDefined());
    expect(gates.at(-1)).toEqual({});

    releaseSecondAnswer?.();
    await waitFor(() => expect(gates.at(-1)).toEqual({ reason: "k.reason" }));
  });
});
