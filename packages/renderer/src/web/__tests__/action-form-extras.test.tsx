import { describe, expect, test } from "bun:test";
import type { ActionFormScreenDefinition } from "@cosmicdrift/kumiko-framework/ui-types";
import type { Dispatcher, Translate } from "../../headless/index.ts";
import { DispatcherProvider, KumikoScreen, NavProvider } from "../../index.ts";
import { createStubNav } from "../../testing.ts";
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
        value={createStubNav({
          route: { screenId: "set-status" },
          navigate: options.navigate ?? (() => {}),
          hrefFor: () => "/set-status",
          searchParams: options.searchParams ?? {},
        })}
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

// Renders the form and fills the required status field, which most cases start from.
function renderBlocked(...args: Parameters<typeof renderForm>) {
  const view = renderForm(...args);
  typeInto("status", "blocked");
  return view;
}

function confirmAs(value: string): void {
  fireEvent.change(screen.getByTestId("action-form-type-to-confirm-input"), { target: { value } });
}

const expectSubmitEnabled = () => waitFor(() => expect(submitDisabled()).toBe(false));

const starredNoteFields: ActionFormScreenDefinition["fields"] = {
  ...baseForm.fields,
  note: { type: "text", markRequired: true },
};

const bannerWithAction = withPreview({
  bannerField: "banner",
  bannerAction: { screen: "set-status", label: "Open it" },
});

describe("actionForm preview banner title and action", () => {
  test("the banner shows its title and a link that opens the declared screen in a new tab, keeping the form", async () => {
    const navigated: unknown[] = [];
    const answer = {
      tone: "warn",
      text: "Check the contract",
      title: "Heads up",
      showAction: true,
    };
    renderBlocked(answering({ count: 1, banner: answer }), bannerWithAction, {
      navigate: (target) => navigated.push(target),
    });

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
    const data = { count: 1, banner: { tone: "warn", text: "Check the contract" } };
    renderBlocked(answering(data), bannerWithAction);
    await screen.findByTestId("action-form-preview-banner");
    expect(screen.queryByTestId("action-form-preview-banner-action")).toBeNull();
  });

  test("the banner title is translated with the banner params", async () => {
    const banner = { text: "Full", titleI18nKey: "tasks:banner.full", params: { total: 5 } };
    renderBlocked(answering({ count: 1, banner }), withPreview({ bannerField: "banner" }), {
      translate: (key, params) =>
        key === "tasks:banner.full" ? `All ${params?.["total"] ?? "?"} in use` : key,
    });
    const title = await screen.findByTestId("action-form-preview-banner-title");
    expect(title.textContent).toBe("All 5 in use");
  });

  test("a banner without title or action has neither", async () => {
    const data = { count: 1, banner: { text: "Plain" } };
    renderBlocked(answering(data), withPreview({ bannerField: "banner" }));
    await screen.findByTestId("action-form-preview-banner");
    expect(screen.queryByTestId("action-form-preview-banner-title")).toBeNull();
    expect(screen.queryByTestId("action-form-preview-banner-action")).toBeNull();
  });
});

describe("actionForm preview assist tone", () => {
  const assistVariant = async (hint: Record<string, unknown>) => {
    const { unmount } = renderBlocked(
      answering({ count: 1, hint }),
      withPreview({ assistField: "hint" }),
    );
    const assist = await screen.findByTestId("action-form-preview-assist");
    const variant = assist.getAttribute("data-variant");
    unmount();
    return variant;
  };

  test("a tone on the assist banner changes its look, without a tone it stays the assist look", async () => {
    expect(await assistVariant({ text: "Costs more", tone: "warn" })).toBe("warning");
    expect(await assistVariant({ text: "Costs more" })).toBe("assist");
  });
});

describe("actionForm typeToConfirm", () => {
  test("the submit stays locked until the fixed text is typed exactly", async () => {
    renderBlocked(answering({ count: 1 }), { ...baseForm, typeToConfirm: "DELETE" });

    screen.getByText("Type “DELETE” to confirm");
    expect(submitDisabled()).toBe(true);
    confirmAs("delete");
    expect(submitDisabled()).toBe(true);
    confirmAs("DELETE");
    await expectSubmitEnabled();
  });

  test("with a field the text to type is that field's current value", async () => {
    renderBlocked(answering({ count: 1 }), { ...baseForm, typeToConfirm: { field: "status" } });

    screen.getByText("Type “blocked” to confirm");
    expect(submitDisabled()).toBe(true);
    confirmAs("blocked");
    await expectSubmitEnabled();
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
    renderBlocked(answering({ count: 1 }), boundForm);

    expect(screen.queryByTestId("action-form-type-to-confirm-input")).toBeNull();
    typeInto("confirmName", "other");
    expect(submitDisabled()).toBe(true);
    typeInto("confirmName", "blocked");
    await expectSubmitEnabled();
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
    renderBlocked(dispatcher, { ...baseForm, typeToConfirm: "DELETE" });

    confirmAs("DELETE");
    await expectSubmitEnabled();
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
    renderBlocked(answering({ count: 1 }), { ...baseForm, fields: starredNoteFields });

    screen.getByTestId("field-mark-required-note");
    expect(screen.queryByTestId("field-mark-required-status")).toBeNull();
    expect(submitDisabled()).toBe(false);
  });
});

describe("actionForm markRequired next to a layout badge", () => {
  const openBadge = { field: "status", badge: { label: "Open", tone: "warn" as const } };
  const renderStarred = (layout: ActionFormScreenDefinition["layout"]) =>
    renderForm(answering({ count: 1 }), { ...baseForm, fields: starredNoteFields, layout });

  test("a layout badge stays visible on every field, also beside a markRequired star", async () => {
    const noteBadge = { field: "note", badge: { label: "Optional", tone: "neutral" as const } };
    renderStarred({ sections: [{ fields: [openBadge, noteBadge] }] });

    screen.getByTestId("field-badge-status");
    screen.getByTestId("field-badge-note");
    screen.getByTestId("field-mark-required-note");
  });

  test("a layout badge on a field without markRequired stays when another field is marked", async () => {
    renderStarred({ sections: [{ fields: [openBadge, "note"] }] });

    screen.getByTestId("field-badge-status");
    screen.getByTestId("field-mark-required-note");
  });
});

describe("actionForm markRequired with hideRequiredMarker", () => {
  test("the layout switch hides the marked asterisk as well", async () => {
    renderBlocked(answering({ count: 1 }), {
      ...baseForm,
      fields: starredNoteFields,
      layout: { hideRequiredMarker: true, sections: [{ fields: ["status", "note"] }] },
    });

    expect(screen.queryByTestId("field-mark-required-note")).toBeNull();
  });

  test("without the switch the same field shows its asterisk", async () => {
    renderForm(answering({ count: 1 }), { ...baseForm, fields: starredNoteFields });

    screen.getByTestId("field-mark-required-note");
  });
});

describe("actionForm markRequired next to required", () => {
  test("a field that is already required gets no second asterisk", async () => {
    renderBlocked(answering({ count: 1 }), {
      ...baseForm,
      fields: { ...baseForm.fields, note: { type: "text", required: true, markRequired: true } },
    });
    expect(screen.queryByTestId("field-mark-required-note")).toBeNull();
  });
});

describe("actionForm preview lockedWhileIncomplete", () => {
  const conditionalStatus = { field: "status", visible: { field: "note", eq: "show" } };
  const readOnlyStatus = { field: "status", readOnly: true };

  test.each<[string, Partial<ActionFormScreenDefinition>, string]>([
    [
      "its layout condition hides",
      { layout: { sections: [{ fields: [conditionalStatus, "note"] }] } },
      "hide",
    ],
    [
      "its layout makes read-only",
      { layout: { sections: [{ fields: [readOnlyStatus, "note"] }] } },
      "something",
    ],
    ["excluded from the write", { writeExcludedFields: ["status"] }, "something"],
  ])("a required field %s does not hold the preview back", async (_label, extra, note) => {
    renderForm(answering({ count: 1 }), withPreview({ lockedWhileIncomplete: true }, extra));
    typeInto("note", note);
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
    await expectSubmitEnabled();
  });

  test("true locks the submit without a reason panel", async () => {
    renderForm(answering({ count: 1 }), withPreview({ lockedWhileIncomplete: true }));

    typeInto("note", "something");
    await waitFor(() => expect(submitDisabled()).toBe(true));
    expect(screen.queryByTestId("action-form-preview-locked")).toBeNull();

    typeInto("status", "blocked");
    await expectSubmitEnabled();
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

  const noRows = { count: 0, tasks: [] };

  test("emptyText shows its own text at zero rows, false hides the list", async () => {
    const { unmount } = renderBlocked(
      answering(noRows),
      withPreview({ facts: [], list: { ...list, emptyText: "Nothing changes" } }),
    );
    await screen.findByText("Nothing changes");
    unmount();

    renderBlocked(
      answering(noRows),
      withPreview({ list: { ...list, emptyText: false }, facts: [] }),
    );
    await screen.findByTestId("action-form-preview");
    expect(screen.queryByText(/no[- ]entries/i)).toBeNull();
    expect(document.querySelector("table")).toBeNull();
  });

  test("an emptyText text shows under facts too, an empty list without it stays hidden", async () => {
    const { unmount } = renderBlocked(
      answering(noRows),
      withPreview({ list: { ...list, emptyText: "Nothing changes" } }),
    );
    await screen.findByText("Nothing changes");
    unmount();

    renderBlocked(answering(noRows), withPreview({ list }));
    await screen.findByTestId("action-form-preview");
    expect(document.querySelector("table")).toBeNull();
  });

  test("showHeader false draws the table without a header row", async () => {
    const { unmount } = renderBlocked(answering(rows), withPreview({ list }));
    await screen.findByText("Customer portal");
    expect(document.querySelector("thead")).not.toBeNull();
    unmount();

    renderBlocked(answering(rows), withPreview({ list: { ...list, showHeader: false } }));
    await screen.findByText("Customer portal");
    expect(document.querySelector("thead")).toBeNull();
  });

  test("display list with three columns shows the first as a type before the name", async () => {
    renderBlocked(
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

  const prefilledOptions: Parameters<typeof renderForm>[2] = {
    searchParams: { tenantId: "t-2" },
    translate: (key, params) => (key === "tasks:note.help" ? `For ${params?.["name"] ?? ""}` : key),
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
    renderForm(dispatcher, referenceForm, prefilledOptions);

    await screen.findByText("For PublicStatus.eu");
  });

  test("a failed lookup keeps the id", async () => {
    const dispatcher = createMockDispatcher({
      query: async () => ({
        isSuccess: false,
        error: { code: "internal_error", httpStatus: 500, message: "down", i18nKey: "errors.down" },
      }),
    });
    renderForm(dispatcher, referenceForm, prefilledOptions);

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
    renderForm(dispatcher, form, prefilledOptions);

    await screen.findByText("For Picked Name");
    expect(asked).toContain("tenant:query:pick-tenant");
  });
});
