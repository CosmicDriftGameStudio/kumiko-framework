import { describe, expect, test } from "bun:test";
import type { ActionFormScreenDefinition } from "@cosmicdrift/kumiko-framework/ui-types";
import type { Dispatcher, Translate } from "../../headless/index.ts";
import { DispatcherProvider, KumikoScreen, NavProvider } from "../../index.ts";
import { createMockDispatcher, fireEvent, render, screen, waitFor } from "./test-utils.tsx";

const baseForm: ActionFormScreenDefinition = {
  id: "set-status",
  type: "actionForm",
  handler: "tasks:write:set-status",
  fields: {
    status: { type: "text", required: true },
    note: { type: "text" },
  },
  layout: { sections: [{ fields: ["status", "note"] }] },
};

const previewBase = {
  query: "tasks:query:set-status-preview",
  fields: ["status"],
  facts: [{ field: "count", label: "Affected tasks", type: "number" as const }],
};

function withPreview(
  preview: Partial<NonNullable<ActionFormScreenDefinition["preview"]>>,
  extra: Partial<ActionFormScreenDefinition> = {},
): ActionFormScreenDefinition {
  return { ...baseForm, ...extra, preview: { ...previewBase, ...preview } };
}

function answering(data: Record<string, unknown>): Dispatcher {
  return createMockDispatcher({ query: async () => ({ isSuccess: true, data }) });
}

function renderForm(
  dispatcher: Dispatcher,
  screenDefinition: ActionFormScreenDefinition,
  options: {
    readonly navigate?: (target: unknown) => void;
    readonly searchParams?: Readonly<Record<string, string>>;
    readonly translate?: Translate;
  } = {},
) {
  return render(
    <DispatcherProvider dispatcher={dispatcher}>
      <NavProvider
        value={{
          route: { screenId: "set-status" },
          navigate: options.navigate ?? (() => {}),
          replace: () => {},
          hrefFor: () => "/set-status",
          searchParams: options.searchParams ?? {},
          setSearchParams: () => {},
        }}
      >
        <KumikoScreen
          schema={{ featureName: "tasks", entities: {}, screens: [screenDefinition] }}
          qn="tasks:screen:set-status"
          {...(options.translate !== undefined && { translate: options.translate })}
        />
      </NavProvider>
    </DispatcherProvider>,
  );
}

function typeInto(id: string, value: string): void {
  const input = document.querySelector<HTMLInputElement>(`#kumiko-edit-${id}`);
  if (input === null) throw new Error(`expected input #kumiko-edit-${id}`);
  fireEvent.change(input, { target: { value } });
}

function submitDisabled(): boolean {
  return screen.getByTestId("render-edit-submit").hasAttribute("disabled");
}

describe("actionForm preview banner title and action", () => {
  test("the banner shows its title and a link that opens the declared screen in a new tab, keeping the form", async () => {
    const navigated: unknown[] = [];
    renderForm(
      answering({
        count: 1,
        banner: { tone: "warn", text: "Check the contract", title: "Heads up", showAction: true },
      }),
      withPreview({
        bannerField: "banner",
        bannerAction: { screen: "set-status", label: "Open it" },
      }),
      { navigate: (target) => navigated.push(target) },
    );

    typeInto("status", "blocked");
    const banner = await screen.findByTestId("action-form-preview-banner");
    expect(screen.getByTestId("action-form-preview-banner-title").textContent).toBe("Heads up");
    expect(banner.textContent).toContain("Check the contract");
    const action = screen.getByTestId("action-form-preview-banner-action");
    expect(action.textContent).toBe("Open it");
    expect(action.getAttribute("target")).toBe("_blank");
    expect(action.getAttribute("href")).toContain("set-status");
    fireEvent.click(action);
    expect(navigated).toEqual([]);
  });

  test("a declared bannerAction stays hidden while the banner does not set showAction", async () => {
    renderForm(
      answering({ count: 1, banner: { tone: "warn", text: "Check the contract" } }),
      withPreview({
        bannerField: "banner",
        bannerAction: { screen: "set-status", label: "Open it" },
      }),
    );
    typeInto("status", "blocked");
    await screen.findByTestId("action-form-preview-banner");
    expect(screen.queryByTestId("action-form-preview-banner-action")).toBeNull();
  });

  test("the banner title is translated with the banner params", async () => {
    renderForm(
      answering({
        count: 1,
        banner: { text: "Full", titleI18nKey: "tasks:banner.full", params: { total: 5 } },
      }),
      withPreview({ bannerField: "banner" }),
      {
        translate: (key, params) =>
          key === "tasks:banner.full" ? `All ${params?.["total"] ?? "?"} in use` : key,
      },
    );
    typeInto("status", "blocked");
    expect((await screen.findByTestId("action-form-preview-banner-title")).textContent).toBe(
      "All 5 in use",
    );
  });

  test("a banner without title or action has neither", async () => {
    renderForm(
      answering({ count: 1, banner: { text: "Plain" } }),
      withPreview({ bannerField: "banner" }),
    );
    typeInto("status", "blocked");
    await screen.findByTestId("action-form-preview-banner");
    expect(screen.queryByTestId("action-form-preview-banner-title")).toBeNull();
    expect(screen.queryByTestId("action-form-preview-banner-action")).toBeNull();
  });
});

describe("actionForm preview assist tone", () => {
  test("a tone on the assist banner changes its look, without a tone it stays the assist look", async () => {
    const { unmount } = renderForm(
      answering({ count: 1, hint: { text: "Costs more", tone: "warn" } }),
      withPreview({ assistField: "hint" }),
    );
    typeInto("status", "blocked");
    const warned = await screen.findByTestId("action-form-preview-assist");
    expect(warned.getAttribute("data-variant")).toBe("warning");
    unmount();

    renderForm(
      answering({ count: 1, hint: { text: "Costs more" } }),
      withPreview({ assistField: "hint" }),
    );
    typeInto("status", "blocked");
    const plain = await screen.findByTestId("action-form-preview-assist");
    expect(plain.getAttribute("data-variant")).toBe("assist");
  });
});

describe("actionForm typeToConfirm", () => {
  test("the submit stays locked until the fixed text is typed exactly", async () => {
    renderForm(answering({ count: 1 }), { ...baseForm, typeToConfirm: "DELETE" });

    typeInto("status", "blocked");
    screen.getByText("Type “DELETE” to confirm");
    expect(submitDisabled()).toBe(true);

    const input = screen.getByTestId("action-form-type-to-confirm-input");
    fireEvent.change(input, { target: { value: "delete" } });
    expect(submitDisabled()).toBe(true);
    fireEvent.change(input, { target: { value: "DELETE" } });
    await waitFor(() => expect(submitDisabled()).toBe(false));
  });

  test("with a field the text to type is that field's current value", async () => {
    renderForm(answering({ count: 1 }), { ...baseForm, typeToConfirm: { field: "status" } });

    typeInto("status", "blocked");
    screen.getByText("Type “blocked” to confirm");
    expect(submitDisabled()).toBe(true);
    fireEvent.change(screen.getByTestId("action-form-type-to-confirm-input"), {
      target: { value: "blocked" },
    });
    await waitFor(() => expect(submitDisabled()).toBe(false));
  });
});

describe("actionForm typeToConfirm with inputField", () => {
  const boundForm: ActionFormScreenDefinition = {
    ...baseForm,
    fields: { ...baseForm.fields, confirmName: { type: "text" } },
    layout: { sections: [{ fields: ["status", "confirmName"] }] },
    typeToConfirm: { field: "status", inputField: "confirmName" },
  };

  test("no second input; the submit unlocks once the bound field equals the value", async () => {
    renderForm(answering({ count: 1 }), boundForm);

    typeInto("status", "blocked");
    expect(screen.queryByTestId("action-form-type-to-confirm-input")).toBeNull();
    typeInto("confirmName", "other");
    expect(submitDisabled()).toBe(true);
    typeInto("confirmName", "blocked");
    await waitFor(() => expect(submitDisabled()).toBe(false));
  });
});

describe("actionForm typeToConfirm after a submit", () => {
  test("a second submit asks for the text again", async () => {
    const writes: unknown[] = [];
    const dispatcher = createMockDispatcher({
      query: async () => ({ isSuccess: true, data: { count: 1 } }),
      write: async (_type: string, payload: unknown) => {
        writes.push(payload);
        return { isSuccess: true, data: {} };
      },
    });
    renderForm(dispatcher, { ...baseForm, typeToConfirm: "DELETE" });

    typeInto("status", "blocked");
    fireEvent.change(screen.getByTestId("action-form-type-to-confirm-input"), {
      target: { value: "DELETE" },
    });
    await waitFor(() => expect(submitDisabled()).toBe(false));
    fireEvent.click(screen.getByTestId("render-edit-submit"));
    await waitFor(() => expect(writes).toHaveLength(1));

    typeInto("status", "again");
    await waitFor(() => {
      const input = screen.getByTestId("action-form-type-to-confirm-input");
      expect(input).toHaveProperty("value", "");
    });
    expect(submitDisabled()).toBe(true);
  });
});

describe("actionForm markRequired", () => {
  test("draws the asterisk without blocking the submit", async () => {
    renderForm(answering({ count: 1 }), {
      ...baseForm,
      fields: { ...baseForm.fields, note: { type: "text", markRequired: true } },
    });

    typeInto("status", "blocked");
    screen.getByTestId("field-mark-required-note");
    expect(screen.queryByTestId("field-mark-required-status")).toBeNull();
    expect(submitDisabled()).toBe(false);
  });
});

describe("actionForm markRequired next to a layout badge", () => {
  test("a layout badge stays visible on every field, also beside a markRequired star", async () => {
    renderForm(answering({ count: 1 }), {
      ...baseForm,
      fields: { ...baseForm.fields, note: { type: "text", markRequired: true } },
      layout: {
        sections: [
          {
            fields: [
              { field: "status", badge: { label: "Open", tone: "warn" } },
              { field: "note", badge: { label: "Optional", tone: "neutral" } },
            ],
          },
        ],
      },
    });

    screen.getByTestId("field-badge-status");
    screen.getByTestId("field-badge-note");
    screen.getByTestId("field-mark-required-note");
  });

  test("a layout badge on a field without markRequired stays when another field is marked", async () => {
    renderForm(answering({ count: 1 }), {
      ...baseForm,
      fields: { ...baseForm.fields, note: { type: "text", markRequired: true } },
      layout: {
        sections: [
          { fields: [{ field: "status", badge: { label: "Open", tone: "warn" } }, "note"] },
        ],
      },
    });

    screen.getByTestId("field-badge-status");
    screen.getByTestId("field-mark-required-note");
  });
});

describe("actionForm markRequired with hideRequiredMarker", () => {
  test("the layout switch hides the marked asterisk as well", async () => {
    renderForm(answering({ count: 1 }), {
      ...baseForm,
      fields: { ...baseForm.fields, note: { type: "text", markRequired: true } },
      layout: { hideRequiredMarker: true, sections: [{ fields: ["status", "note"] }] },
    });

    typeInto("status", "blocked");
    expect(screen.queryByTestId("field-mark-required-note")).toBeNull();
  });

  test("without the switch the same field shows its asterisk", async () => {
    renderForm(answering({ count: 1 }), {
      ...baseForm,
      fields: { ...baseForm.fields, note: { type: "text", markRequired: true } },
    });

    screen.getByTestId("field-mark-required-note");
  });
});

describe("actionForm markRequired next to required", () => {
  test("a field that is already required gets no second asterisk", async () => {
    renderForm(answering({ count: 1 }), {
      ...baseForm,
      fields: { ...baseForm.fields, note: { type: "text", required: true, markRequired: true } },
    });
    typeInto("status", "blocked");
    expect(screen.queryByTestId("field-mark-required-note")).toBeNull();
  });
});

describe("actionForm preview lockedWhileIncomplete", () => {
  test("a required field its layout condition hides does not hold the preview back", async () => {
    renderForm(
      answering({ count: 1 }),
      withPreview(
        { lockedWhileIncomplete: true },
        {
          layout: {
            sections: [
              {
                fields: [{ field: "status", visible: { field: "note", eq: "show" } }, "note"],
              },
            ],
          },
        },
      ),
    );
    typeInto("note", "hide");
    await screen.findByTestId("action-form-preview");
    expect(submitDisabled()).toBe(false);
  });

  test("a required field its layout makes read-only does not hold the preview back", async () => {
    renderForm(
      answering({ count: 1 }),
      withPreview(
        { lockedWhileIncomplete: true },
        { layout: { sections: [{ fields: [{ field: "status", readOnly: true }, "note"] }] } },
      ),
    );
    typeInto("note", "something");
    await screen.findByTestId("action-form-preview");
    expect(submitDisabled()).toBe(false);
  });

  test("a required field excluded from the write does not hold the preview back", async () => {
    renderForm(
      answering({ count: 1 }),
      withPreview({ lockedWhileIncomplete: true }, { writeExcludedFields: ["status"] }),
    );
    typeInto("note", "something");
    await screen.findByTestId("action-form-preview");
    expect(submitDisabled()).toBe(false);
  });

  test("shows the reason and locks the submit while a required field is empty, then releases it", async () => {
    renderForm(
      answering({ count: 1 }),
      withPreview({ lockedWhileIncomplete: { reasonI18nKey: "Pick a status first" } }),
    );

    typeInto("note", "something");
    const locked = await screen.findByTestId("action-form-preview-locked");
    expect(locked.textContent).toBe("Pick a status first");
    expect(submitDisabled()).toBe(true);

    typeInto("status", "blocked");
    await waitFor(() => expect(screen.queryByTestId("action-form-preview-locked")).toBeNull());
    await waitFor(() => expect(submitDisabled()).toBe(false));
  });

  test("true locks the submit without a reason panel", async () => {
    renderForm(answering({ count: 1 }), withPreview({ lockedWhileIncomplete: true }));

    typeInto("note", "something");
    await waitFor(() => expect(submitDisabled()).toBe(true));
    expect(screen.queryByTestId("action-form-preview-locked")).toBeNull();

    typeInto("status", "blocked");
    await waitFor(() => expect(submitDisabled()).toBe(false));
  });

  test("without it an incomplete form leaves the submit alone", async () => {
    renderForm(answering({ count: 1 }), withPreview({}));
    typeInto("note", "something");
    expect(screen.queryByTestId("action-form-preview-locked")).toBeNull();
    expect(submitDisabled()).toBe(false);
  });
});

describe("actionForm preview list options", () => {
  const rows = {
    count: 0,
    tasks: [{ kind: "Postgres", title: "Customer portal", after: "2 GB" }],
  };
  const list = {
    field: "tasks",
    columns: [
      { field: "title", label: "Task" },
      { field: "after", label: "Size" },
    ],
  };

  test("emptyText shows its own text at zero rows, false hides the list", async () => {
    const empty = { count: 0, tasks: [] };
    const { unmount } = renderForm(
      answering(empty),
      withPreview({ facts: [], list: { ...list, emptyText: "Nothing changes" } }),
    );
    typeInto("status", "blocked");
    await screen.findByText("Nothing changes");
    unmount();

    renderForm(answering(empty), withPreview({ list: { ...list, emptyText: false }, facts: [] }));
    typeInto("status", "blocked");
    await screen.findByTestId("action-form-preview");
    expect(screen.queryByText(/no[- ]entries/i)).toBeNull();
    expect(document.querySelector("table")).toBeNull();
  });

  test("an emptyText text shows under facts too, an empty list without it stays hidden", async () => {
    const empty = { count: 0, tasks: [] };
    const { unmount } = renderForm(
      answering(empty),
      withPreview({ list: { ...list, emptyText: "Nothing changes" } }),
    );
    typeInto("status", "blocked");
    await screen.findByText("Nothing changes");
    unmount();

    renderForm(answering(empty), withPreview({ list }));
    typeInto("status", "blocked");
    await screen.findByTestId("action-form-preview");
    expect(document.querySelector("table")).toBeNull();
  });

  test("showHeader false draws the table without a header row", async () => {
    const { unmount } = renderForm(answering(rows), withPreview({ list }));
    typeInto("status", "blocked");
    await screen.findByText("Customer portal");
    expect(document.querySelector("thead")).not.toBeNull();
    unmount();

    renderForm(answering(rows), withPreview({ list: { ...list, showHeader: false } }));
    typeInto("status", "blocked");
    await screen.findByText("Customer portal");
    expect(document.querySelector("thead")).toBeNull();
  });

  test("display list with three columns shows the first as a type before the name", async () => {
    renderForm(
      answering(rows),
      withPreview({
        display: "list",
        list: {
          field: "tasks",
          columns: [
            { field: "kind", label: "Type" },
            { field: "title", label: "Task" },
            { field: "after", label: "Size" },
          ],
        },
      }),
    );
    typeInto("status", "blocked");
    const panel = await screen.findByTestId("action-form-preview");
    await waitFor(() =>
      expect([...panel.querySelectorAll("dt")].map((dt) => dt.textContent)).toContain(
        "Postgres · Customer portal",
      ),
    );
    expect(panel.textContent).toContain("2 GB");
  });
});

describe("actionForm fieldDescriptions with a reference placeholder", () => {
  const referenceForm: ActionFormScreenDefinition = {
    id: "set-status",
    type: "actionForm",
    handler: "tasks:write:set-status",
    fields: {
      tenantId: { type: "reference", entity: "tenant:tenant", labelField: "name", required: true },
      note: { type: "text" },
    },
    layout: { sections: [{ fields: ["tenantId", "note"] }] },
    urlPrefillFields: ["tenantId"],
    fieldDescriptions: { note: { key: "tasks:note.help", params: { name: "tenantId" } } },
  };

  test("the help text names the chosen record instead of its id", async () => {
    const dispatcher = createMockDispatcher({
      query: async (type: string) =>
        type === "tenant:query:tenant-directory"
          ? {
              isSuccess: true,
              data: { rows: [{ id: "t-2", label: "PublicStatus.eu" }], nextCursor: null },
            }
          : { isSuccess: true, data: { rows: [], nextCursor: null } },
    });
    renderForm(dispatcher, referenceForm, {
      searchParams: { tenantId: "t-2" },
      translate: (key, params) =>
        key === "tasks:note.help" ? `For ${params?.["name"] ?? ""}` : key,
    });

    await screen.findByText("For PublicStatus.eu");
  });

  test("a failed lookup keeps the id", async () => {
    const dispatcher = createMockDispatcher({
      query: async () => ({
        isSuccess: false,
        error: { code: "internal_error", httpStatus: 500, message: "down", i18nKey: "errors.down" },
      }),
    });
    renderForm(dispatcher, referenceForm, {
      searchParams: { tenantId: "t-2" },
      translate: (key, params) =>
        key === "tasks:note.help" ? `For ${params?.["name"] ?? ""}` : key,
    });

    await screen.findByText("For t-2");
  });

  test("a reference with an optionsQuery is named through that query, not the entity list", async () => {
    const asked: string[] = [];
    const dispatcher = createMockDispatcher({
      query: async (type: string) => {
        asked.push(type);
        return type === "tenant:query:pick-tenant"
          ? { isSuccess: true, data: { rows: [{ id: "t-2", label: "Picked Name" }] } }
          : { isSuccess: true, data: { rows: [], nextCursor: null } };
      },
    });
    const form: ActionFormScreenDefinition = {
      ...referenceForm,
      fields: {
        ...referenceForm.fields,
        tenantId: {
          type: "reference",
          entity: "tenant:tenant",
          labelField: "name",
          optionsQuery: "tenant:query:pick-tenant",
        },
      },
    };
    renderForm(dispatcher, form, {
      searchParams: { tenantId: "t-2" },
      translate: (key, params) =>
        key === "tasks:note.help" ? `For ${params?.["name"] ?? ""}` : key,
    });

    await screen.findByText("For Picked Name");
    expect(asked).toContain("tenant:query:pick-tenant");
  });
});
