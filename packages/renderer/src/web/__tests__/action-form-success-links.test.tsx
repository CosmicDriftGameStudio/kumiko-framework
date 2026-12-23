import { describe, expect, mock, test } from "bun:test";
import type { ActionFormScreenDefinition } from "@cosmicdrift/kumiko-framework/ui-types";
import userEvent from "@testing-library/user-event";
import type { Dispatcher } from "../../headless/index.ts";
import type { FeatureSchema } from "../../index.ts";
import { DispatcherProvider, KumikoScreen, NavProvider } from "../../index.ts";
import { createStubNav } from "../../testing.ts";
import { createMockDispatcher, render, screen, waitFor } from "./test-utils.tsx";

const CREATE_PAIR = {
  id: "create-pair",
  type: "actionForm",
  handler: "demo:write:create-pair",
  fields: {
    name: { type: "text", required: true },
    note: { type: "text" },
  },
  layout: { sections: [{ fields: ["name", "note"] }] },
  successLinks: [
    { screen: "customer-edit", idFrom: "customerId", label: "demo.link.customer" },
    { screen: "order-edit", idFrom: "orderId", label: "demo.link.order" },
    { screen: "pair-list", label: "demo.link.list" },
  ],
} as unknown as ActionFormScreenDefinition;

const SCHEMA: FeatureSchema = {
  featureName: "demo",
  entities: {},
  screens: [
    CREATE_PAIR,
    { id: "customer-edit", type: "entityEdit", entity: "customer" },
    { id: "order-edit", type: "entityEdit", entity: "order" },
    { id: "pair-list", type: "entityList", entity: "customer" },
    { id: "cockpit", type: "custom" },
  ] as unknown as FeatureSchema["screens"],
};

const LABELS: Readonly<Record<string, string>> = {
  "demo.link.customer": "Open customer",
  "demo.link.order": "Open order",
  "demo.link.list": "Back to list",
  "demo.name.hint": "Full name",
  "demo.saved": "Pair created",
};

type WriteResult =
  | { readonly isSuccess: true; readonly data: Record<string, unknown> }
  | { readonly isSuccess: false };

function dispatcherReturning(result: WriteResult): Dispatcher {
  return createMockDispatcher({
    write: async () =>
      result.isSuccess
        ? result
        : {
            isSuccess: false,
            error: {
              code: "handler_failed",
              httpStatus: 500,
              i18nKey: "errors.internal",
              message: "Handler said no",
              details: {},
            },
          },
  });
}

function renderPairSchema(
  schema: FeatureSchema,
  dispatcher: Dispatcher,
  navigate: (...args: unknown[]) => void = () => {},
) {
  return render(
    <DispatcherProvider dispatcher={dispatcher}>
      <NavProvider
        value={createStubNav({
          route: { screenId: "demo:screen:create-pair" },
          navigate,
          hrefFor: () => "#",
        })}
      >
        <KumikoScreen
          schema={schema}
          qn="demo:screen:create-pair"
          translate={(key) => LABELS[key] ?? key}
        />
      </NavProvider>
    </DispatcherProvider>,
  );
}

async function openScreen(
  screenDefinition: ActionFormScreenDefinition,
  result: WriteResult,
  navigate?: (...args: unknown[]) => void,
): Promise<void> {
  const screens = [screenDefinition, ...SCHEMA.screens.slice(1)];
  renderPairSchema({ ...SCHEMA, screens }, dispatcherReturning(result), navigate);
  await waitFor(() => screen.getByTestId("render-edit-form"));
}

async function submitForm(...args: Parameters<typeof openScreen>): Promise<void> {
  await openScreen(...args);
  const user = userEvent.setup();
  await user.type(fieldInput("name"), "Ada");
  await user.click(screen.getByTestId("render-edit-submit"));
}

function fieldInput(field: "name" | "note"): HTMLInputElement {
  const input = screen.getByTestId(`field-${field}`).querySelector("input");
  if (!input) throw new Error(`expected a ${field} input`);
  return input;
}

const succeeded = (data: Record<string, unknown> = {}): WriteResult => ({ isSuccess: true, data });
const BOTH_IDS = succeeded({ customerId: "c-1", orderId: "o-1" });
const linkText = (index: number) =>
  screen.getByTestId(`action-form-success-link-${index}`).textContent;

const COCKPIT_LINK = {
  ...CREATE_PAIR,
  successLinks: [{ screen: "cockpit", params: { cmd: "duplicateOfId" }, label: "demo.link.list" }],
} as unknown as ActionFormScreenDefinition;

describe("actionForm successLinks", () => {
  test("shows the default text and one link per target after a successful submit", async () => {
    await submitForm(CREATE_PAIR, BOTH_IDS);

    await waitFor(() => screen.getByTestId("action-form-success"));
    const box = screen.getByTestId("action-form-success");
    expect(box.textContent).toContain("kumiko.actionForm.success");
    expect([0, 1, 2].map(linkText)).toEqual(["Open customer", "Open order", "Back to list"]);
  });

  test.each<[string, ActionFormScreenDefinition, WriteResult, number, unknown, unknown]>([
    [
      "to a record screen carries the id from the payload",
      CREATE_PAIR,
      BOTH_IDS,
      1,
      { screenId: "order-edit", entityId: "o-1" },
      undefined,
    ],
    [
      "to a list screen without idFrom is shown and carries no id",
      CREATE_PAIR,
      succeeded(),
      2,
      { screenId: "pair-list" },
      undefined,
    ],
    [
      "to a custom screen carries search params from the payload",
      COCKPIT_LINK,
      succeeded({ duplicateOfId: "m-7" }),
      0,
      { screenId: "cockpit" },
      { searchParams: { cmd: "m-7" } },
    ],
  ])("a link %s", async (_label, definition, result, index, target, options) => {
    const navigate = mock(() => {});
    await submitForm(definition, result, navigate);
    await waitFor(() => screen.getByTestId(`action-form-success-link-${index}`));

    await userEvent.setup().click(screen.getByTestId(`action-form-success-link-${index}`));

    expect(navigate).toHaveBeenCalledWith(target, options);
  });

  test("hides a link to a record screen when the payload carries no string id", async () => {
    await submitForm(CREATE_PAIR, succeeded({ customerId: "c-1" }));

    await waitFor(() => screen.getByTestId("action-form-success-link-0"));
    expect(screen.queryByTestId("action-form-success-link-1")).toBeNull();
    screen.getByTestId("action-form-success-link-2");
  });

  test("a link whose param field is missing from the payload is hidden", async () => {
    const withMessage = { ...COCKPIT_LINK, successMessage: "demo.saved" };
    await submitForm(withMessage as ActionFormScreenDefinition, succeeded());

    await waitFor(() =>
      expect(screen.getByTestId("action-form-success").textContent).toContain("Pair created"),
    );
    expect(screen.queryByTestId("action-form-success-link-0")).toBeNull();
  });

  test("uses successMessage as the box text when declared", async () => {
    const withMessage = { ...CREATE_PAIR, successMessage: "demo.saved" };
    await submitForm(withMessage as ActionFormScreenDefinition, BOTH_IDS);

    await waitFor(() =>
      expect(screen.getByTestId("action-form-success").textContent).toContain("Pair created"),
    );
  });

  test("the box disappears with the next edit", async () => {
    await submitForm(CREATE_PAIR, BOTH_IDS);
    await waitFor(() => screen.getByTestId("action-form-success"));

    await userEvent.setup().type(fieldInput("name"), "x");

    await waitFor(() => expect(screen.queryByTestId("action-form-success")).toBeNull());
  });

  test("a rejected submit shows the handler error, keeps the values and no box", async () => {
    const resetting = { ...CREATE_PAIR, resetOnSuccess: true };
    await submitForm(resetting as ActionFormScreenDefinition, { isSuccess: false });

    await waitFor(() => screen.getByTestId("render-edit-form-error"));
    expect(fieldInput("name").value).toBe("Ada");
    expect(screen.queryByTestId("action-form-success")).toBeNull();
  });
});

describe("actionForm resetOnSuccess", () => {
  const RESETTING = {
    ...CREATE_PAIR,
    successLinks: undefined,
    resetOnSuccess: true,
  } as unknown as ActionFormScreenDefinition;

  test.each<[string, ActionFormScreenDefinition, string]>([
    ["clears the typed values after a successful submit and keeps the success box", RESETTING, ""],
    [
      "keeps the typed values when resetOnSuccess is off",
      {
        ...RESETTING,
        resetOnSuccess: undefined,
        successMessage: "demo.saved",
      } as ActionFormScreenDefinition,
      "Ada",
    ],
  ])("%s", async (_label, definition, expected) => {
    await submitForm(definition, succeeded());

    await waitFor(() => screen.getByTestId("action-form-success"));
    expect(fieldInput("name").value).toBe(expected);
  });
});

describe("actionForm resetOnSuccess with load", () => {
  test("reseeds the form from the record as saved, not from the stale loaded copy", async () => {
    let storedNote = "old";
    const dispatcher = createMockDispatcher({
      query: async () => ({
        isSuccess: true,
        data: { name: "Ada", note: storedNote },
      }),
      write: async () => {
        storedNote = "saved";
        return { isSuccess: true, data: {} };
      },
    });
    const loadingReset = {
      ...CREATE_PAIR,
      successLinks: undefined,
      resetOnSuccess: true,
      load: { query: "demo:query:record:detail", singleton: true },
    } as unknown as ActionFormScreenDefinition;
    renderPairSchema({ ...SCHEMA, screens: [loadingReset] }, dispatcher);
    await waitFor(() => expect(fieldInput("note").value).toBe("old"));

    const user = userEvent.setup();
    await user.type(fieldInput("note"), "x");
    await user.click(screen.getByTestId("render-edit-submit"));

    await waitFor(() => expect(fieldInput("note").value).toBe("saved"));
    screen.getByTestId("action-form-success");
  });
});

describe("field placeholder", () => {
  test("is translated and set on a single-line text input", async () => {
    const hinted = {
      ...CREATE_PAIR,
      layout: {
        sections: [{ fields: [{ field: "name", placeholder: "demo.name.hint" }, "note"] }],
      },
    };
    await openScreen(hinted as unknown as ActionFormScreenDefinition, succeeded());

    expect(fieldInput("name").getAttribute("placeholder")).toBe("Full name");
    expect(fieldInput("note").hasAttribute("placeholder")).toBe(false);
  });
});
