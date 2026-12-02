import { describe, expect, test } from "bun:test";
import type { ActionFormScreenDefinition } from "@cosmicdrift/kumiko-framework/ui-types";
import { DispatcherProvider, KumikoScreen, NavProvider } from "../../index.ts";
import { createMockDispatcher, fireEvent, render, screen, waitFor } from "./test-utils.tsx";

const PERSON_ID = "11111111-1111-4111-8111-111111111111";

const resetForm: ActionFormScreenDefinition = {
  id: "reset",
  type: "actionForm",
  handler: "auth:write:reset",
  fields: {
    userId: { type: "reference", entity: "user:user", labelField: "displayName", required: true },
    note: { type: "text" },
  },
  layout: { sections: [{ fields: [{ field: "userId", readOnly: true }, "note"] }] },
  valueDisplay: "text",
  urlPrefillFields: ["userId"],
};

describe("actionForm read-only reference field", () => {
  test("shows the display name instead of the id and submits the id", async () => {
    const written: unknown[] = [];
    const dispatcher = createMockDispatcher({
      query: async (type: string) =>
        type === "tenant:query:member-directory"
          ? { isSuccess: true, data: { rows: [{ id: PERSON_ID, label: "Ada Lovelace" }] } }
          : { isSuccess: true, data: { rows: [], nextCursor: null } },
      write: async (_type: string, payload: unknown) => {
        written.push(payload);
        return { isSuccess: true, data: {} };
      },
    });
    render(
      <DispatcherProvider dispatcher={dispatcher}>
        <NavProvider
          value={{
            route: { screenId: "auth:screen:reset" },
            navigate: () => {},
            replace: () => {},
            hrefFor: () => "",
            searchParams: { userId: PERSON_ID },
            setSearchParams: () => {},
          }}
        >
          <KumikoScreen
            schema={{ featureName: "auth", entities: {}, screens: [resetForm] }}
            qn="auth:screen:reset"
          />
        </NavProvider>
      </DispatcherProvider>,
    );

    await screen.findByText("Ada Lovelace");
    expect(document.body.textContent).not.toContain(PERSON_ID);

    const note = document.querySelector<HTMLInputElement>("#kumiko-edit-note");
    if (note === null) throw new Error("expected note input");
    fireEvent.change(note, { target: { value: "x" } });
    fireEvent.click(screen.getByTestId("render-edit-submit"));
    await waitFor(() => expect(written).toEqual([{ userId: PERSON_ID, note: "x" }]));
  });
});
