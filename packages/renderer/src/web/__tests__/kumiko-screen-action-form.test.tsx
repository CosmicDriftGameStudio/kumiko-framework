import { describe, expect, test } from "bun:test";
import type {
  ActionFormScreenDefinition,
  EntityEditScreenDefinition,
  EntityListScreenDefinition,
  ScreenDefinition,
} from "@cosmicdrift/kumiko-framework/ui-types";
import { type ReactNode, useState } from "react";
import { extractIdField } from "../../components/reference-create-dialog.tsx";
import type { Dispatcher } from "../../headless/index.ts";
import type { FeatureSchema, NavApi, NavTarget } from "../../index.ts";
import {
  AppFeaturesProvider,
  DispatcherProvider,
  ExtensionSectionsProvider,
  type ExtensionSectionsProviderProps,
  KumikoScreen,
  NavProvider,
  useNavigateWithInitialValues,
} from "../../index.ts";
import { createStubNav } from "../../testing.ts";
import {
  clickSubmitOnceEnabled,
  editScreen,
  listScreen,
  schema,
} from "./_kumiko-screen-helpers.tsx";
import { fireEvent, makeDispatcher, render, screen, taskEntity, waitFor } from "./test-utils.tsx";

type Fields = ActionFormScreenDefinition["fields"];

const titleOnly: Fields = { title: { type: "text", required: true } };

function actionForm(
  id: string,
  fields: Fields = titleOnly,
  overrides: Partial<ActionFormScreenDefinition> = {},
): ActionFormScreenDefinition {
  return {
    id,
    type: "actionForm",
    handler: `tasks:write:task:${id}`,
    fields,
    layout: { sections: [{ title: "x", fields: Object.keys(fields) }] },
    ...overrides,
  };
}

const quickAddFields: Fields = {
  title: { type: "text", required: true },
  priority: { type: "number", default: 1 },
};

const tasksWith = (...screens: ScreenDefinition[]): FeatureSchema => ({ ...schema, screens });

type MountOptions = {
  readonly nav?: Partial<NavApi>;
  readonly dispatcher?: Dispatcher;
  /** Without it there is no AppFeaturesProvider: screens resolve from `host` alone. */
  readonly features?: readonly FeatureSchema[];
  readonly extensions?: ExtensionSectionsProviderProps["value"];
};

function mount(host: FeatureSchema, screenId: string, options: MountOptions = {}): void {
  const { nav, dispatcher = makeDispatcher(), features, extensions = {} } = options;
  let tree = (
    <DispatcherProvider dispatcher={dispatcher}>
      <ExtensionSectionsProvider value={extensions}>
        <KumikoScreen schema={host} qn={`${host.featureName}:screen:${screenId}`} />
      </ExtensionSectionsProvider>
    </DispatcherProvider>
  );
  if (features !== undefined) {
    tree = <AppFeaturesProvider features={features}>{tree}</AppFeaturesProvider>;
  }
  if (nav !== undefined) {
    tree = <NavProvider value={createStubNav(nav)}>{tree}</NavProvider>;
  }
  render(tree);
}

function recordingNav(screenId: string) {
  const calls: NavTarget[] = [];
  const nav: Partial<NavApi> = {
    route: { screenId },
    navigate: (target) => {
      if ("screenId" in target) calls.push(target);
    },
    hrefFor: (target) => ("screenId" in target ? `/${target.screenId}` : ""),
  };
  return { calls, nav };
}

function recordingWrites(data: Record<string, unknown> = { id: "x" }) {
  const writes: { type: string; payload: unknown }[] = [];
  const dispatcher = makeDispatcher({
    write: async (type: string, payload: unknown) => {
      writes.push({ type, payload });
      return { isSuccess: true, data };
    },
  });
  return { writes, dispatcher };
}

function inputValue(fieldName: string): string {
  const input = screen.getByTestId(`field-${fieldName}`).querySelector("input");
  if (input === null) throw new Error(`expected an <input> inside field-${fieldName}`);
  return input.value;
}

async function fillAndSubmit(field: string, value: string): Promise<void> {
  const input = screen.getByTestId(`field-${field}`).querySelector("input") as HTMLInputElement;
  fireEvent.change(input, { target: { value } });
  await clickSubmitOnceEnabled();
}

const TopBanner = () => <div data-testid="action-form-header-slot">top banner</div>;

const BottomAction = () => <button type="button" data-testid="action-form-footer-slot" />;

function OpenWith({
  screenId,
  values,
}: {
  readonly screenId: string;
  readonly values: Record<string, unknown>;
}): ReactNode {
  const navigateWithInitialValues = useNavigateWithInitialValues();
  return (
    <button
      type="button"
      data-testid="open-screen"
      onClick={() => navigateWithInitialValues({ screenId }, values)}
    />
  );
}

const UpdateTimeline = ({
  initialValues,
}: {
  initialValues?: Readonly<Record<string, unknown>>;
}) => <div data-testid="update-timeline">{String(initialValues?.["incidentId"] ?? "(none)")}</div>;

describe("KumikoScreen", () => {
  // Non-CRUD form on a write handler: same RenderEdit stack as entityEdit, but submit
  // calls the declared handler instead of <feature>:write:<entity>:create.
  test("actionForm renders the fields and submit writes to the declared handler", async () => {
    const { writes, dispatcher } = recordingWrites({ id: "new-id" });
    mount(tasksWith(actionForm("quick-add", quickAddFields)), "quick-add", { dispatcher });

    screen.getByTestId("render-edit-form");
    expect(screen.getByTestId("field-title").querySelector("input")).toBeTruthy();

    await fillAndSubmit("title", "New Task");
    await waitFor(() => expect(writes.length).toBe(1));
    expect(writes[0]?.type).toBe("tasks:write:task:quick-add");
    // payloadMode="values": all form values are sent, defaults included.
    expect(writes[0]?.payload).toEqual({ title: "New Task", priority: 1 });
  });

  test("actionForm: slots.header and slots.footer both render", () => {
    const withSlots = actionForm("quick-add-slots", titleOnly, {
      slots: {
        header: { react: { __component: "TopBanner" } },
        footer: { react: { __component: "BottomAction" } },
      },
    });
    mount(tasksWith(withSlots), "quick-add-slots", { extensions: { TopBanner, BottomAction } });

    screen.getByTestId("action-form-header-slot");
    screen.getByTestId("action-form-footer-slot");
    screen.getByTestId("render-edit-submit");
  });

  test.each([
    ["submitStyle 'danger'", "danger", "destructive"],
    ["no submitStyle", undefined, "default"],
  ] as const)("actionForm with %s renders that button variant", (_name, submitStyle, variant) => {
    const form = actionForm("quick-add", quickAddFields, {
      ...(submitStyle !== undefined && { submitStyle }),
    });
    mount(tasksWith(form), "quick-add");

    expect(screen.getByTestId("render-edit-submit").getAttribute("data-variant")).toBe(variant);
  });

  const toList = { screenId: "task-list" };
  const byLease = { screen: "task-edit", idFrom: "leaseId" };
  const childOfLease = { id: "child", leaseId: "parent" };

  async function submitRedirect(redirect: string | typeof byLease, data: Record<string, unknown>) {
    const { calls, nav } = recordingNav("quick-add");
    const { dispatcher } = recordingWrites(data);
    const form = actionForm("quick-add", titleOnly, { redirect });
    mount(tasksWith(form, editScreen, listScreen), "quick-add", { nav, dispatcher });

    await fillAndSubmit("title", "go");
    await waitFor(() => expect(calls.length).toBe(1));
    return calls[0];
  }

  // An entityList target never carries an id.
  test.each([
    ["entityList: no entityId", { id: "x" }],
    ["a result without id: no entityId key", {}],
  ])("actionForm redirect, %s", async (_name, data) => {
    const target = await submitRedirect("task-list", data);

    expect(target).toEqual(toList);
    expect(Object.hasOwn(target ?? {}, "entityId")).toBe(false);
  });

  // `idFrom` names the payload field the id comes from, for handlers that write a child
  // but redirect to the parent.
  test.each([
    ["entityEdit: appends data.id", "task-edit", { id: "x" }, "x"],
    ["idFrom: the parent id", byLease, childOfLease, "parent"],
    ["idFrom missing: no id, not data.id", byLease, { id: "child" }, undefined],
    ["string redirect: data.id, no other payload field", "task-edit", childOfLease, "child"],
  ])("actionForm redirect, %s", async (_name, redirect, data, entityId) => {
    const target = await submitRedirect(redirect, data);

    const id = entityId !== undefined && { entityId };
    expect(target).toEqual({ screenId: "task-edit", ...id });
  });

  const entityList = (id: string, entity = "task"): EntityListScreenDefinition => ({
    id,
    type: "entityList",
    entity,
    columns: ["title"],
  });
  const featureOf = (
    featureName: string,
    entity: string,
    screens: ScreenDefinition[],
  ): FeatureSchema => ({ featureName, entities: { [entity]: taskEntity }, screens });

  test("actionForm with a cross-feature redirect to an entityList navigates without id", async () => {
    const { calls, nav } = recordingNav("quick-add");
    const { dispatcher } = recordingWrites();
    const form = actionForm("quick-add", titleOnly, {
      redirect: "statements:screen:statement-upload-list",
    });
    const tasks = tasksWith(form, listScreen);
    const statements = featureOf("statements", "statement", [
      entityList("statement-upload-list", "statement"),
    ]);
    mount(tasks, "quick-add", { nav, dispatcher, features: [tasks, statements] });

    await fillAndSubmit("title", "go");
    await waitFor(() => expect(calls.length).toBe(1));
    expect(calls[0]).toEqual({ screenId: "statement-upload-list" });
    expect(Object.hasOwn(calls[0] ?? {}, "entityId")).toBe(false);
  });

  // The QN names "vehicles": a same-short-id entityList elsewhere (which never carries
  // an id) must not win by being found first, neither foreign nor own.
  test.each([
    ["appends the entityId", "vehicle-wizard", [], []],
    [
      "resolves in the QN's feature, not the first id match",
      "wizard",
      [],
      [featureOf("decoy", "task", [entityList("wizard")])],
    ],
    ["is not shadowed by an own screen of that id", "wizard", [entityList("wizard")], []],
  ])("actionForm cross-feature redirect to entityEdit %s", async (_name, target, own, decoys) => {
    const { calls, nav } = recordingNav("vehicle-start");
    const { dispatcher } = recordingWrites();
    const decodeScreen = actionForm(
      "vehicle-start",
      { vin: { type: "text", required: true } },
      {
        handler: "vehicle-vin-decode:write:vehicle:decode",
        redirect: `vehicles:screen:${target}`,
      },
    );
    const wizard: EntityEditScreenDefinition = {
      id: target,
      type: "entityEdit",
      entity: "vehicle",
      layout: { sections: [{ title: "x", fields: ["title"] }] },
    };
    const decode = featureOf("vehicle-vin-decode", "task", [decodeScreen, ...own]);
    const vehicles = featureOf("vehicles", "vehicle", [wizard]);
    mount(decode, "vehicle-start", { nav, dispatcher, features: [decode, ...decoys, vehicles] });

    await fillAndSubmit("vin", "1HGCM82633A004352");
    await waitFor(() => expect(calls.length).toBe(1));
    expect(calls[0]).toEqual({ screenId: target, entityId: "x" });
  });

  describe("extractIdField", () => {
    test("returns the string value of own fields", () => {
      expect(extractIdField({ leaseId: "x" }, "leaseId")).toBe("x");
    });

    test("missing field, non-string, and non-object → undefined", () => {
      expect(extractIdField({}, "leaseId")).toBeUndefined();
      expect(extractIdField({ leaseId: 5 }, "leaseId")).toBeUndefined();
      expect(extractIdField(null, "leaseId")).toBeUndefined();
      expect(extractIdField("leaseId", "leaseId")).toBeUndefined();
    });

    test("Prototype keys do not resolve (own-property guard)", () => {
      expect(extractIdField({}, "constructor")).toBeUndefined();
      expect(extractIdField(Object.create({ leaseId: "x" }), "leaseId")).toBeUndefined();
    });
  });

  // redirect adds a cancel button to the same target; `cancelTarget: false` removes it
  // for single-action screens ("send test mail").
  test.each([
    ["only a redirect", {}, true],
    ["cancelTarget: false", { cancelTarget: false as const }, false],
  ])("actionForm with %s: cancel button shown = %p", (_name, overrides, shown) => {
    const form = actionForm("quick-add", titleOnly, { redirect: "task-list", ...overrides });
    mount(tasksWith(form, listScreen), "quick-add");

    expect(screen.queryByTestId("render-edit-cancel") !== null).toBe(shown);
  });

  test.each([
    ["a screen id, even without redirect", "task-list", "task-list"],
    ["a cross-feature QN", "statements:screen:statement-upload-list", "statement-upload-list"],
  ])("actionForm cancelTarget as %s: cancel navigates there", (_name, cancelTarget, screenId) => {
    const { calls, nav } = recordingNav("quick-add");
    const form = actionForm("quick-add", titleOnly, { cancelTarget });
    mount(tasksWith(form, listScreen), "quick-add", { nav });

    fireEvent.click(screen.getByTestId("render-edit-cancel"));
    expect(calls).toEqual([{ screenId }]);
  });

  // A rowAction kind=navigate sets `?taskId=r1`; the actionForm prefills from it.
  test.each([
    [
      "override field defaults",
      {
        title: { type: "text", default: "default-title" },
        priority: { type: "number", default: 1 },
        isDone: { type: "boolean", default: false },
      },
      { title: "Pre-filled", priority: "9", isDone: "true" },
      { title: "Pre-filled", priority: "9" },
    ],
    [
      "fall back to the default for an invalid number",
      { priority: { type: "number", default: 7 } },
      { priority: "not-a-number" },
      { priority: "7" },
    ],
  ] as const)("actionForm searchParams %s", (_name, fields, searchParams, expected) => {
    const form = actionForm("approve", fields, { urlPrefillFields: Object.keys(fields) });
    const nav = { route: { screenId: "approve" }, hrefFor: () => "/x", searchParams };
    mount(tasksWith(form), "approve", { nav });

    for (const [field, value] of Object.entries(expected)) expect(inputValue(field)).toBe(value);
  });

  const payoutScreen = actionForm(
    "payout",
    {
      title: { type: "text", default: "default-title" },
      iban: { type: "text", default: "own-iban" },
      secret: { type: "text", sensitive: true },
    },
    { urlPrefillFields: ["title", "secret"] },
  );

  test.each([
    [
      "a crafted link never fills a sensitive field",
      { title: "declared", iban: "attacker-iban", secret: "leak" },
      { title: "declared", iban: "own-iban", secret: "" },
    ],
    [
      "handoff values as URL params stay out",
      { iban: "DE-from-agent", agentPrefill: "1" },
      { iban: "own-iban" },
    ],
  ])("actionForm prefills only urlPrefillFields: %s", (_name, searchParams, expected) => {
    const nav = { route: { screenId: "payout" }, hrefFor: () => "/x", searchParams };
    mount(tasksWith(payoutScreen), "payout", { nav });

    for (const [field, value] of Object.entries(expected)) expect(inputValue(field)).toBe(value);
  });

  /** Starts on a button that hands `values` over to `target`, then clicks it. */
  function handOff(
    target: ActionFormScreenDefinition,
    values: Record<string, unknown>,
    dispatcher: Dispatcher,
    searchParamWrites: unknown[] = [],
  ): void {
    // biome-ignore lint/correctness/noComponentHookFactories: closes over the handOff parameters; defined once per test run, never during a render
    function Harness(): ReactNode {
      const [route, setRoute] = useState<{ screenId: string }>({ screenId: "home" });
      const nav = createStubNav({
        route,
        navigate: (to: NavTarget) => {
          if ("screenId" in to) setRoute({ screenId: to.screenId });
        },
        hrefFor: () => "/x",
        setSearchParams: (update: Record<string, string | null>) => searchParamWrites.push(update),
      });
      return (
        <NavProvider value={nav}>
          {route.screenId === target.id ? (
            <KumikoScreen schema={tasksWith(target)} qn={`tasks:screen:${target.id}`} />
          ) : (
            <OpenWith screenId={target.id} values={values} />
          )}
        </NavProvider>
      );
    }
    render(
      <DispatcherProvider dispatcher={dispatcher}>
        <Harness />
      </DispatcherProvider>,
    );
    fireEvent.click(screen.getByTestId("open-screen"));
  }

  test("useNavigateWithInitialValues hands values over without touching the query", async () => {
    const searchParamWrites: unknown[] = [];
    const values = { iban: "DE-from-agent", secret: "leak" };
    handOff(payoutScreen, values, makeDispatcher(), searchParamWrites);

    await waitFor(() => screen.getByTestId("field-iban"));
    expect(inputValue("iban")).toBe("DE-from-agent");
    expect(inputValue("secret")).toBe("");
    expect(searchParamWrites).toEqual([]);
  });

  test("actionForm load: a handoff with load.idParam loads, only loaded values fill", async () => {
    const leaseScreen = actionForm(
      "lease-note",
      { reason: { type: "text" }, note: { type: "text" }, leaseId: { type: "text" } },
      {
        handler: "tasks:write:lease:note",
        layout: { sections: [{ title: "x", fields: ["reason", "note"] }] },
        load: { query: "tasks:query:lease:detail", idParam: "leaseId", passPrefill: true },
      },
    );
    const queryPayloads: unknown[] = [];
    const dispatcher = makeDispatcher({
      query: async (_type: string, payload: unknown) => {
        queryPayloads.push(payload);
        return { isSuccess: true, data: { reason: "aus load reason", note: "aus load" } };
      },
    });
    handOff(leaseScreen, { leaseId: "L1", reason: "x", note: "from-handoff" }, dispatcher);

    await waitFor(() => expect(inputValue("note")).toBe("aus load"));
    expect(inputValue("reason")).toBe("aus load reason");
    expect(queryPayloads[0]).toEqual({ leaseId: "L1", reason: "x", note: "from-handoff" });
    expect(screen.queryByTestId("render-edit-form")).not.toBeNull();
  });

  test("actionForm submitLabel: the i18n key lands on the submit button", () => {
    const form = actionForm(
      "approve",
      { note: { type: "text" } },
      {
        submitLabel: "actions.approve",
      },
    );
    mount(tasksWith(form), "approve");

    // The fallback translator returns unknown keys as they are.
    expect(screen.getByTestId("render-edit-submit").textContent).toBe("actions.approve");
  });

  test("actionForm without redirect: after success the user stays on the form", async () => {
    const { calls, nav } = recordingNav("quick-add");
    const { writes, dispatcher } = recordingWrites();
    mount(tasksWith(actionForm("quick-add")), "quick-add", { nav, dispatcher });

    await fillAndSubmit("title", "stay");
    // Wait for the write, else the navigate check races the async submit.
    await waitFor(() => expect(writes.length).toBe(1));
    expect(calls).toEqual([]);
  });

  test("custom screen without a registered component: placeholder names feature + screen", () => {
    const dashboard: ScreenDefinition = {
      id: "dashboard",
      type: "custom",
      renderer: { react: "Dashboard" },
    };
    mount(tasksWith(dashboard), "dashboard");

    const placeholder = screen.getByTestId("kumiko-screen-custom-placeholder");
    expect(placeholder.getAttribute("data-variant")).toBe("error");
    expect(placeholder.textContent).toContain("dashboard");
    expect(placeholder.textContent).toContain("tasks");
    expect(placeholder.textContent).toContain("clientFeatures");
  });

  // Auto-navigate passes `schema.screens[].id` to nav.navigate. The registry stores short
  // ids; a QN-form id must still be stripped, or the URL gets double-qualified.
  test.each([
    ["the short id from the schema", schema],
    [
      "a QN-form id stripped to the short id",
      tasksWith({ ...editScreen, id: "tasks:screen:task-edit" }, listScreen),
    ],
  ])("entityList New button navigates with %s", async (_name, host) => {
    const { calls, nav } = recordingNav("task-list");
    mount(host, "task-list", { nav });
    await waitFor(() => expect(screen.queryByTestId("kumiko-screen-loading")).toBeNull());

    fireEvent.click(screen.getByTestId("render-list-create"));
    await waitFor(() => expect(calls.length).toBe(1));
    expect(calls[0]).toEqual({ screenId: "task-edit" });
  });
});

// actionForm has no record, so extension sections get the initial form values
// (searchParams prefill included) as initialValues.
describe("KumikoScreen: actionForm extension-section", () => {
  test("extension-section receives initialValues including searchParams prefill", () => {
    const form = actionForm(
      "post-update",
      { incidentId: { type: "text", required: true }, body: { type: "text", required: true } },
      {
        layout: {
          sections: [
            {
              kind: "extension",
              title: "Timeline",
              component: { react: { __component: "UpdateTimeline" } },
            },
            { title: "Update", fields: ["incidentId", "body"] },
          ],
        },
        urlPrefillFields: ["incidentId"],
      },
    );
    const nav = { route: { screenId: "post-update" }, searchParams: { incidentId: "inc-7" } };
    mount(tasksWith(form), "post-update", { nav, extensions: { UpdateTimeline } });

    expect(screen.getByTestId("update-timeline").textContent).toBe("inc-7");
  });
});
