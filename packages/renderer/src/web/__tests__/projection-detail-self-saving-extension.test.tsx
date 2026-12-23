import { describe, expect, test } from "bun:test";
import type { ProjectionDetailScreenDefinition } from "@cosmicdrift/kumiko-framework/ui-types";
import { type ReactNode, useState } from "react";
import type { Dispatcher } from "../../headless/index.ts";
import {
  DispatcherProvider,
  ExtensionSectionsProvider,
  KumikoScreen,
  useExtensionFormSubmit,
} from "../../index.ts";
import { act, createMockDispatcher, fireEvent, render, screen, waitFor } from "./test-utils.tsx";

function SelfSavingNotes(): ReactNode {
  const composed = useExtensionFormSubmit({
    dirty: true,
    onSubmit: async () => ({ isSuccess: true }),
  });
  return <span data-testid="self-saving-composed">{String(composed)}</span>;
}

type SubmitResult = { readonly isSuccess: boolean; readonly errorKey?: string };
// Set per test: components have to be module-level, so the outcome comes from here.
let submitNotes: (entityId: string) => SubmitResult = () => ({ isSuccess: true });

function RegisteringNotes({ entityId }: { entityId: string | null }): ReactNode {
  const [dirty, setDirty] = useState(false);
  useExtensionFormSubmit({ dirty, onSubmit: async (ctx) => submitNotes(ctx.entityId) });
  return (
    <button type="button" data-testid="notes-touch" onClick={() => setDirty(true)}>
      {entityId}
    </button>
  );
}

function detailScreenWith(
  component: string,
  extra: { readonly contributesToFormSubmit?: boolean } = {},
): ProjectionDetailScreenDefinition {
  return {
    id: "session-detail",
    type: "projectionDetail",
    query: "sessions:query:user-session:detail",
    idParam: "id",
    layout: {
      sections: [
        {
          kind: "extension",
          title: "Notes",
          component: { react: { __component: component } },
          entityName: "user-session",
          ...extra,
        },
      ],
    },
  };
}

function renderDetail(component: "SelfSavingNotes" | "RegisteringNotes") {
  const dispatcher: Dispatcher = createMockDispatcher({
    query: async () => ({
      isSuccess: true,
      data: { userId: "user-42", createdAt: "2026-07-01T00:00:00Z" },
    }),
  });
  const screenDefinition = detailScreenWith(
    component,
    component === "RegisteringNotes" ? { contributesToFormSubmit: true } : {},
  );
  render(
    <DispatcherProvider dispatcher={dispatcher}>
      <ExtensionSectionsProvider value={{ SelfSavingNotes, RegisteringNotes }}>
        <KumikoScreen
          schema={{ featureName: "sessions", entities: {}, screens: [screenDefinition] }}
          qn="sessions:screen:session-detail"
          entityId="sess-1"
        />
      </ExtensionSectionsProvider>
    </DispatcherProvider>,
  );
}

/** Saves the page once the extension turned the Save on. */
async function touchAndSubmit() {
  await waitFor(() => screen.getByTestId("notes-touch"));
  const submit = await waitFor(() => screen.getByTestId("render-edit-submit"));
  expect((submit as HTMLButtonElement).disabled).toBe(true);
  fireEvent.click(screen.getByTestId("notes-touch"));
  await waitFor(() => expect((submit as HTMLButtonElement).disabled).toBe(false));
  await act(async () => {
    fireEvent.submit(screen.getByTestId("render-edit-form"));
  });
}

describe("KumikoScreen / projectionDetail extension and the page Save", () => {
  test("a self-saving extension asks for the form host but keeps its own save and gets no page Save", async () => {
    renderDetail("SelfSavingNotes");
    const composed = await waitFor(() => screen.getByTestId("self-saving-composed"));
    expect(composed.textContent).toBe("false");
    expect(screen.queryByTestId("render-edit-submit")).toBeNull();
  });

  test("a layout of only an extension section that registers with the form host still gets its Save, which runs the extension's submit", async () => {
    const submitted: string[] = [];
    submitNotes = (entityId) => {
      submitted.push(entityId);
      return { isSuccess: true };
    };
    renderDetail("RegisteringNotes");
    await touchAndSubmit();
    await waitFor(() => expect(submitted).toEqual(["sess-1"]));
  });

  test.each<[string, string | undefined, string]>([
    ["its errorKey", "sessions.errors.notes-failed", "sessions.errors.notes-failed"],
    [
      "the generic save-failed key when none is given",
      undefined,
      "A custom field could not be saved.",
    ],
  ])("a failing extension submit shows the banner with %s", async (_label, errorKey, expected) => {
    submitNotes = () => ({ isSuccess: false, ...(errorKey !== undefined && { errorKey }) });
    renderDetail("RegisteringNotes");
    await touchAndSubmit();
    const banner = await waitFor(() => screen.getByTestId("render-edit-extension-error-key"));
    expect(banner.textContent).toBe(expected);
  });
});
