// The projectionDetail screen type (read-only single-row inspector), which the E2E generator
// skips explicitly because it has no CRUD: loading, the way back, extension sections.

import { describe, expect, test } from "bun:test";
import { type ReactNode, useState } from "react";
import type { ExtensionSectionProps, NavTarget } from "../../index.ts";
import { useDispatcher, useExtensionFormSubmit, usePrimitives } from "../../index.ts";
import { BareFormProvider } from "../primitives/index.tsx";
import {
  type DetailOverrides,
  type DetailSetup,
  detailScreen,
  mountDetail,
  nameSection,
  ORDER_ID,
  ORDER_QUERY,
  openCustomer,
  order,
  part,
  type Row,
  type Sections,
  showDetail,
} from "./_projection-detail-stage.tsx";
import {
  act,
  click,
  fireEvent,
  inputOf,
  mountScreen,
  screen,
  waitFor,
  within,
} from "./test-utils.tsx";

const submitButton = () => screen.queryByTestId("render-edit-submit");
const cards = () => document.querySelectorAll('[data-slot="card"]');

describe("projectionDetail record", () => {
  test("fetches the row via idParam and renders it as plain text, no submit button", async () => {
    const { queries } = await mountDetail();
    expect(queries).toEqual([{ type: ORDER_QUERY, payload: { id: ORDER_ID } }]);
    expect(screen.getByTestId("field-name").textContent).toContain("Loft 4B");
    expect(screen.getByTestId("field-name").querySelector("input")).toBeNull();
    expect(submitButton()).toBeNull();
  });

  test("valueDisplay:'form' opts back into the disabled-Input look", async () => {
    await mountDetail({ valueDisplay: "form" });
    expect(inputOf("name").value).toBe("Loft 4B");
    expect(inputOf("name").disabled).toBe(true);
  });

  // The shim stamps every field as type:"text", so field.renderer is the only per-type format.
  test("field.renderer formats a value past the shim's synthesized type:'text' field", async () => {
    const createdAt = "2026-07-01T00:00:00Z";
    const fields = ["name", { field: "createdAt", renderer: { format: "timestamp" } }] as const;
    await mountDetail(
      { sections: [{ title: "Order", fields: [...fields] }] },
      { record: { ...order, createdAt } },
    );
    const rendered = screen.getByTestId("field-value-createdAt").textContent;
    expect(rendered).not.toBe(createdAt);
    expect(rendered).not.toBe("");
  });

  // The shim rebuilds `layout` from `sections`; a naive rebuild would drop `width`.
  test("layout.width survives the projectionDetail → entityEdit shim", async () => {
    await mountDetail({ layout: { width: "full", sections: [nameSection] } });
    expect(screen.getByTestId("render-edit-form").querySelector(".max-w-full")).not.toBeNull();
  });

  test("switching records remounts the body", async () => {
    const names: Row = { "o-1": "Loft 4B", "o-2": "Warehouse 9" };
    const record = ({ id }: Row) => ({ name: names[String(id)] });
    const { update } = await mountDetail({}, { record });
    screen.getByText("Loft 4B");
    update({ entityId: "o-2" });
    // Waiting for the second record proves the remount completed; the absence of the first
    // alone would pass on timing even without the key.
    await screen.findByText("Warehouse 9");
    expect(screen.queryByText("Loft 4B")).toBeNull();
  });

  test("missing entityId shows an error banner instead of crashing", async () => {
    const pending = Promise.withResolvers<Row>();
    showDetail({}, { entityId: undefined, record: () => pending.promise });
    expect(part("missing-id").getAttribute("role")).toBe("alert");
    // useQuery's effect fired anyway (unconditional hook): settle it before unmount.
    await act(async () => pending.resolve({}));
  });

  // No write path means nothing to discard; back navigation is the breadcrumb's job. Declared
  // actions once disappeared along with a footer hidden to get rid of Cancel.
  test("never shows Cancel, even with a listScreenId, while declared actions still render", async () => {
    await mountDetail({ listScreenId: "order-list", actions: [openCustomer] });
    screen.getByTestId("render-edit-action-open-customer");
    expect(screen.queryByTestId("render-edit-cancel")).toBeNull();
  });
});

describe("record not found", () => {
  const caller = { ...detailScreen({}), id: "account-detail", query: "shop:query:account:detail" };
  const toCaller = { screenId: "account-detail", entityId: "acc-1" };
  const returnTo = { returnTo: "account-detail/acc-1" };
  const listed = { listScreenId: "order-list" };

  test("shows the not-found empty state", async () => {
    showDetail({}, { record: null });
    await screen.findByTestId("kumiko-screen-record-missing");
  });

  test.each<[string, DetailOverrides, Record<string, string>, NavTarget]>([
    ["with returnTo it goes to the caller, not the list", listed, returnTo, toCaller],
    ["with returnTo and no list screen it still offers it", {}, returnTo, toCaller],
    ["without returnTo it goes to the listScreenId", listed, {}, { screenId: "order-list" }],
  ])("back button: %s", async (_name, overrides, searchParams, target) => {
    const { navigated } = showDetail(overrides, {
      record: null,
      screens: [caller],
      // Inside an app, unlike the other cases: the button checks which targets the app knows.
      appFeatures: undefined,
      nav: { route: { screenId: "order-detail" }, searchParams },
    });
    await click(await screen.findByTestId("kumiko-screen-record-missing-back"));
    expect(navigated).toEqual([target]);
  });
});

function OrderNotes({ entityName, entityId }: ExtensionSectionProps): ReactNode {
  return (
    <div data-testid="order-notes">
      {entityName}:{entityId ?? "(none)"}
    </div>
  );
}

function ReloadingSection({ reloadHost }: ExtensionSectionProps): ReactNode {
  return (
    <button type="button" data-testid="reload-host" onClick={() => reloadHost?.()}>
      reload
    </button>
  );
}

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

function RegisteringNotes({ entityId }: ExtensionSectionProps): ReactNode {
  const [dirty, setDirty] = useState(false);
  useExtensionFormSubmit({ dirty, onSubmit: async (ctx) => submitNotes(ctx.entityId) });
  return (
    <button type="button" data-testid="notes-touch" onClick={() => setDirty(true)}>
      {entityId}
    </button>
  );
}

// An extension with a form of its own renders inside the host's <form>, and HTML does not
// nest forms: browsers then degrade the inner submit to a GET of the outer form (a password
// once leaked into a URL). DefaultForm degrades to a <div> and preventDefaults its own submit.
function FormExtensionSection({ entityId }: ExtensionSectionProps): ReactNode {
  const dispatcher = useDispatcher();
  const { Form, Button } = usePrimitives();
  const onSubmit = (): void => {
    void dispatcher.write("shop:write:order:update", { id: entityId, note: "updated" });
  };
  return (
    <BareFormProvider>
      <Form
        testId="nested-section-form"
        onSubmit={onSubmit}
        actions={
          <Button type="submit" testId="nested-section-submit">
            Save note
          </Button>
        }
      >
        <div data-testid="nested-section-marker" />
      </Form>
    </BareFormProvider>
  );
}

const extensions = {
  OrderNotes,
  ReloadingSection,
  SelfSavingNotes,
  RegisteringNotes,
  FormExtensionSection,
};

const extension = (component: keyof typeof extensions, contributesToFormSubmit?: boolean) => ({
  kind: "extension" as const,
  title: "Notes",
  component: { react: { __component: component } },
  entityName: "purchase-order",
  ...(contributesToFormSubmit && { contributesToFormSubmit }),
});
const mountSections = (sections: Sections, setup: DetailSetup = {}) =>
  mountDetail({ sections }, { extensions, ...setup });

// Extension sections without contributesToFormSubmit persist themselves and are allowed here.
describe("extension section", () => {
  // Without fields it has the shape of a fieldless secretMint form, which does have a submit.
  test.each<[string, Sections]>([
    ["next to fields", [nameSection, extension("OrderNotes")]],
    ["as the only section", [extension("OrderNotes")]],
  ])("%s: gets entityId and declared entityName, no submit button", async (_name, sections) => {
    await mountSections(sections);
    // The declared entityName must win over the shim's placeholder, or the section would
    // filter and write against the wrong entity.
    expect(screen.getByTestId("order-notes").textContent).toBe("purchase-order:o-1");
    expect(submitButton()).toBeNull();
  });

  test("a fieldless secretMint form keeps its submit button enabled", async () => {
    mountScreen(
      {
        id: "mint-token",
        type: "secretMint",
        handler: "shop:write:token:mint",
        fields: {},
        layout: { sections: [{ title: "Mint", fields: [] }] },
        reveal: { fields: [{ field: "token", label: "Token" }] },
      },
      { feature: { featureName: "shop" }, appFeatures: [] },
    );
    const submit = await screen.findByTestId("render-edit-submit");
    expect(submit.matches(":disabled")).toBe(false);
  });

  test("reloadHost refetches the host's detail query", async () => {
    const { queries } = await mountSections([extension("ReloadingSection")]);
    expect(queries).toHaveLength(1);
    await click(screen.getByTestId("reload-host"));
    await waitFor(() => expect(queries).toHaveLength(2));
  });
});

describe("extension section in a tab", () => {
  const tabs: Sections = [
    { ...nameSection, id: "overview" },
    { id: "notes", ...extension("OrderNotes") },
  ];

  test.each([
    ["fields", "overview", "field-name", "order-notes"],
    ["extension", "notes", "order-notes", "field-name"],
  ])(
    "the active %s tab alone is mounted, in an unframed padded panel",
    async (_name, tab, shown, hidden) => {
      await mountDetail({ tabs: true, sections: tabs }, { extensions, tab });
      const panel = screen.getByTestId(shown).closest('[data-slot="card"]');
      expect(screen.queryByTestId(hidden)).toBeNull();
      expect(cards()).toHaveLength(1);
      expect(panel?.className).not.toMatch(/bg-card|shadow/);
      expect(panel?.innerHTML).toContain("p-[var(--card-padding)]");
      // The tab strip already labels the panel; the section must not repeat it.
      expect(screen.getAllByText("Notes")).toHaveLength(1);
    },
  );

  test("receives the entityId there as well and does not repeat its title", async () => {
    await mountDetail({ tabs: true, sections: tabs }, { extensions, tab: "notes" });
    expect(screen.getByTestId("order-notes").textContent).toBe("purchase-order:o-1");
    expect(within(screen.getByTestId("section-extension-Notes")).queryByText("Notes")).toBeNull();
  });
});

describe("extension section and the page Save", () => {
  /** Saves the page once the extension turned the Save on. */
  async function touchAndSubmit() {
    await mountSections([extension("RegisteringNotes", true)]);
    const submit = screen.getByTestId("render-edit-submit");
    expect(submit.matches(":disabled")).toBe(true);
    await click(screen.getByTestId("notes-touch"));
    await waitFor(() => expect(submit.matches(":disabled")).toBe(false));
    await act(async () => {
      fireEvent.submit(screen.getByTestId("render-edit-form"));
    });
  }

  test("a self-saving extension keeps its own save and gets no page Save", async () => {
    await mountSections([extension("SelfSavingNotes")]);
    expect(screen.getByTestId("self-saving-composed").textContent).toBe("false");
    expect(submitButton()).toBeNull();
  });

  test("a registering extension without any field gets a Save that runs its submit", async () => {
    const submitted: string[] = [];
    submitNotes = (entityId) => {
      submitted.push(entityId);
      return { isSuccess: true };
    };
    await touchAndSubmit();
    await waitFor(() => expect(submitted).toEqual([ORDER_ID]));
  });

  test.each<[string, SubmitResult, string]>([
    ["its errorKey", { isSuccess: false, errorKey: "shop.notes-failed" }, "shop.notes-failed"],
    ["the generic text", { isSuccess: false }, "A custom field could not be saved."],
  ])("a failing extension submit shows the banner with %s", async (_name, result, expected) => {
    submitNotes = () => result;
    await touchAndSubmit();
    const banner = await screen.findByTestId("render-edit-extension-error-key");
    expect(banner.textContent).toBe(expected);
  });
});

test("an extension's own <form> degrades to a <div>, its submit writes without submitting the host", async () => {
  const { container, dispatcher } = await mountSections([
    nameSection,
    extension("FormExtensionSection"),
  ]);
  screen.getByTestId("nested-section-form");
  expect(container.querySelectorAll("form")).toHaveLength(1);

  // The write cannot prove this part: the outer handleSubmit is a no-op on a readOnly screen.
  let hostSubmits = 0;
  screen.getByTestId("render-edit-form").addEventListener("submit", () => {
    hostSubmits += 1;
  });
  await click(screen.getByTestId("nested-section-submit"));
  await waitFor(() =>
    expect(dispatcher.sent).toEqual([
      { type: "shop:write:order:update", payload: { id: ORDER_ID, note: "updated" } },
    ]),
  );
  expect(hostSubmits).toBe(0);
});
