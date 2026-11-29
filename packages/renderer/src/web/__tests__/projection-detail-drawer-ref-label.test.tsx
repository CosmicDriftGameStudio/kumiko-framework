import { describe, expect, test } from "bun:test";
import type {
  ActionFormScreenDefinition,
  ProjectionDetailScreenDefinition,
} from "@cosmicdrift/kumiko-framework/ui-types";
import type { Dispatcher } from "../../headless/index.ts";
import type { FeatureSchema } from "../../index.ts";
import {
  createStaticLocaleResolver,
  DispatcherProvider,
  KumikoScreen,
  LocaleProvider,
} from "../../index.ts";
import { createMockDispatcher, fireEvent, render, screen, waitFor, within } from "./test-utils.tsx";

const noteForm: ActionFormScreenDefinition = {
  id: "session-note-drawer",
  type: "actionForm",
  handler: "sessions:write:session:note",
  fields: { userId: { type: "text" }, note: { type: "text", required: true } },
  layout: { sections: [{ fields: ["userId", "note"] }] },
};

const detail: ProjectionDetailScreenDefinition = {
  id: "session-detail",
  type: "projectionDetail",
  query: "sessions:query:user-session:detail",
  idParam: "id",
  layout: { sections: [{ title: "Session", fields: ["userId", "createdAt"] }] },
  actions: [
    {
      kind: "drawer",
      id: "add-note",
      label: { key: "actions.addNoteFor", params: { name: "userId" } },
      headingFields: ["userId"],
      screen: "session-note-drawer",
      params: { pick: ["userId"] },
    },
  ],
};

const schema: FeatureSchema = {
  featureName: "sessions",
  entities: {},
  screens: [detail, noteForm],
};

describe("KumikoScreen / projectionDetail drawer action with a { key, params } label", () => {
  test("fills the drawer submit button from the record", async () => {
    const dispatcher: Dispatcher = createMockDispatcher({
      query: async () => ({
        isSuccess: true,
        data: { userId: "user-42", createdAt: "2026-07-01T00:00:00Z" },
      }),
    });
    render(
      <LocaleProvider
        resolver={createStaticLocaleResolver()}
        fallbackBundles={[{ en: { "actions.addNoteFor": "Add note for {name}" } }]}
      >
        <DispatcherProvider dispatcher={dispatcher}>
          <KumikoScreen schema={schema} qn="sessions:screen:session-detail" entityId="sess-1" />
        </DispatcherProvider>
      </LocaleProvider>,
    );
    await waitFor(() => screen.getByTestId("render-edit-form"));
    fireEvent.click(screen.getByTestId("render-edit-action-add-note"));
    const drawer = within(await screen.findByTestId("toolbar-drawer-add-note"));
    await waitFor(() => drawer.getByTestId("field-note"));
    expect(drawer.getByTestId("render-edit-submit").textContent).toBe("Add note for user-42");
  });
});
