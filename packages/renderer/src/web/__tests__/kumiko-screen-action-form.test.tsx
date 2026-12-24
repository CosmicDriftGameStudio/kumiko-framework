import { describe, expect, test } from "bun:test";
import type {
  ActionFormScreenDefinition,
  EntityEditScreenDefinition,
  ScreenDefinition,
} from "@cosmicdrift/kumiko-framework/ui-types";
import { type ReactNode, useState } from "react";
import { extractIdField } from "../../components/reference-create-dialog.tsx";
import type { FeatureSchema } from "../../index.ts";
import { NavProvider, useNavigateWithInitialValues } from "../../index.ts";
import { createStubNav } from "../../testing.ts";
import {
  actionForm,
  clickSubmitOnceEnabled,
  editScreen,
  listScreen,
  mountTasks,
  press,
  taskEdit,
  taskList,
} from "./_kumiko-screen-helpers.tsx";
import { inputOf, screen, taskEntity, typeInto, waitFor } from "./test-utils.tsx";

type Fields = ActionFormScreenDefinition["fields"];

const titleOnly: Fields = { title: { type: "text", required: true } };
const quickAdd: Fields = { ...titleOnly, priority: { type: "number", default: 1 } };

const valuesOf = (fields: Record<string, unknown>) =>
  Object.fromEntries(Object.keys(fields).map((field) => [field, inputOf(field).value]));

async function submitTitle(value: string) {
  typeInto("title", value);
  await clickSubmitOnceEnabled();
}

const TopBanner = () => <p>top banner</p>;
const BottomAction = () => <p>bottom action</p>;

// Non-CRUD form on a write handler: same RenderEdit stack as entityEdit, but submit calls the
// declared handler instead of <feature>:write:<entity>:create.
describe("KumikoScreen actionForm", () => {
  test("writes all values to the declared handler; without redirect the user stays", async () => {
    const { writes, navigated } = mountTasks(actionForm("quick-add", quickAdd));
    screen.getByTestId("render-edit-form");
    await submitTitle("New Task");

    await waitFor(() => expect(writes.length).toBe(1));
    // payloadMode="values": all form values are sent, defaults included.
    expect(writes[0]).toEqual({
      type: "tasks:write:task:quick-add",
      payload: { title: "New Task", priority: 1 },
    });
    expect(navigated).toStrictEqual([]);
  });

  test("slots.header and slots.footer both render around the form", () => {
    const slots = {
      header: { react: { __component: "TopBanner" } },
      footer: { react: { __component: "BottomAction" } },
    };
    mountTasks(actionForm("quick-add", titleOnly, { slots }), {
      extensions: { TopBanner, BottomAction },
    });
    expect(screen.queryByText("top banner")).not.toBeNull();
    expect(screen.queryByText("bottom action")).not.toBeNull();
    expect(screen.queryByTestId("render-edit-submit")).not.toBeNull();
  });

  // The form has no record, so the section gets the initial form values, URL prefill included.
  test("an extension section receives the initial values with the URL prefill", () => {
    const timeline = {
      kind: "extension" as const,
      title: "Timeline",
      component: { react: { __component: "UpdateTimeline" } },
    };
    const form = actionForm("post-update", titleOnly, {
      layout: { sections: [timeline, { title: "Update", fields: ["title"] }] },
      urlPrefillFields: ["title"],
    });
    mountTasks(form, {
      nav: { searchParams: { title: "inc-7" } },
      extensions: { UpdateTimeline },
    });
    expect(screen.getByTestId("update-timeline").textContent).toBe("inc-7");
  });

  test.each<[string, Partial<ActionFormScreenDefinition>, string]>([
    ["submitStyle danger", { submitStyle: "danger" }, "destructive"],
    ["no submitStyle", {}, "default"],
  ])("%s renders that button variant", (_name, extra, variant) => {
    mountTasks(actionForm("quick-add", quickAdd, extra));
    expect(screen.getByTestId("render-edit-submit").getAttribute("data-variant")).toBe(variant);
  });

  test("submitLabel: the i18n key lands on the submit button", () => {
    mountTasks(actionForm("approve", titleOnly, { submitLabel: "actions.approve" }));
    // The fallback translator returns unknown keys as they are.
    expect(screen.getByTestId("render-edit-submit").textContent).toBe("actions.approve");
  });

  // redirect adds a cancel button to the same target; `cancelTarget: false` removes it
  // for single-action screens ("send test mail").
  test.each<[string, Partial<ActionFormScreenDefinition>, boolean]>([
    ["only a redirect: shown", {}, true],
    ["cancelTarget: false: not shown", { cancelTarget: false }, false],
  ])("cancel button, %s", (_name, extra, shown) => {
    mountTasks(actionForm("quick-add", titleOnly, { redirect: "task-list", ...extra }), {
      screens: [listScreen],
    });
    expect(screen.queryByTestId("render-edit-cancel") !== null).toBe(shown);
  });

  test.each([
    ["a screen id, even without redirect", "task-list", "task-list"],
    ["a cross-feature QN", "statements:screen:statement-upload-list", "statement-upload-list"],
  ])("cancelTarget as %s: cancel navigates there", async (_name, cancelTarget, screenId) => {
    const form = actionForm("quick-add", titleOnly, { cancelTarget });
    const { navigated } = mountTasks(form, { screens: [listScreen] });
    await press("render-edit-cancel");
    expect(navigated).toEqual([{ screenId }]);
  });
});

describe("KumikoScreen actionForm: redirect", () => {
  const featureOf = (featureName: string, ...screens: ScreenDefinition[]): FeatureSchema => ({
    featureName,
    entities: { task: taskEntity },
    screens,
  });

  type RedirectCase = {
    name: string;
    redirect: NonNullable<ActionFormScreenDefinition["redirect"]>;
    written?: Record<string, unknown>;
    own?: ScreenDefinition[];
    others?: FeatureSchema[];
    expected: { screenId: string; entityId?: string };
  };

  // `idFrom` names the payload field the id comes from, for handlers that write a child
  // but redirect to the parent.
  const byLease = { screen: "task-edit", idFrom: "leaseId" };
  const childOfLease = { id: "child", leaseId: "parent" };
  const wizard: EntityEditScreenDefinition = taskEdit({ id: "wizard" });
  const listNamedWizard = taskList({ id: "wizard" });

  test.each<RedirectCase>([
    {
      name: "an entityList target never carries an id",
      redirect: "task-list",
      expected: { screenId: "task-list" },
    },
    {
      name: "a result without id adds no entityId key",
      redirect: "task-edit",
      written: {},
      expected: { screenId: "task-edit" },
    },
    {
      name: "an entityEdit target appends data.id",
      redirect: "task-edit",
      expected: { screenId: "task-edit", entityId: "x" },
    },
    {
      name: "idFrom takes the parent id",
      redirect: byLease,
      written: childOfLease,
      expected: { screenId: "task-edit", entityId: "parent" },
    },
    {
      name: "idFrom missing in the result: no id, not data.id",
      redirect: byLease,
      written: { id: "child" },
      expected: { screenId: "task-edit" },
    },
    {
      name: "a string redirect takes data.id, no other payload field",
      redirect: "task-edit",
      written: childOfLease,
      expected: { screenId: "task-edit", entityId: "child" },
    },
    {
      name: "an entityList of another feature gets no id",
      redirect: "statements:screen:statement-upload-list",
      others: [featureOf("statements", taskList({ id: "statement-upload-list" }))],
      expected: { screenId: "statement-upload-list" },
    },
    {
      name: "an entityEdit of another feature appends the id",
      redirect: "vehicles:screen:wizard",
      others: [featureOf("vehicles", wizard)],
      expected: { screenId: "wizard", entityId: "x" },
    },
    // A list of the same short id (which never carries an id) must not win by being found first.
    {
      name: "the feature of the QN counts, not the first match of the id",
      redirect: "vehicles:screen:wizard",
      others: [featureOf("decoy", listNamedWizard), featureOf("vehicles", wizard)],
      expected: { screenId: "wizard", entityId: "x" },
    },
    {
      name: "an own screen of that id does not shadow the QN",
      redirect: "vehicles:screen:wizard",
      own: [listNamedWizard],
      others: [featureOf("vehicles", wizard)],
      expected: { screenId: "wizard", entityId: "x" },
    },
  ])("$name", async ({ redirect, written = { id: "x" }, own = [], others, expected }) => {
    const form = actionForm("quick-add", titleOnly, { redirect });
    const screens = [editScreen, listScreen, ...own];
    const { navigated } = mountTasks(form, {
      screens,
      write: () => ({ isSuccess: true, data: written }),
      ...(others !== undefined && {
        appFeatures: [featureOf("tasks", form, ...screens), ...others],
      }),
    });
    await submitTitle("go");
    await waitFor(() => expect(navigated).toStrictEqual([expected]));
  });

  test.each<[string, unknown, string, string | undefined]>([
    ["own string field", { leaseId: "x" }, "leaseId", "x"],
    ["missing field", {}, "leaseId", undefined],
    ["non-string value", { leaseId: 5 }, "leaseId", undefined],
    ["null", null, "leaseId", undefined],
    ["non-object", "leaseId", "leaseId", undefined],
    ["key of Object.prototype", {}, "constructor", undefined],
    ["inherited field", Object.create({ leaseId: "x" }), "leaseId", undefined],
  ])("extractIdField: %s", (_name, data, field, expected) => {
    expect(extractIdField(data, field)).toBe(expected);
  });
});

describe("KumikoScreen actionForm: prefill", () => {
  const defaults: Fields = {
    title: { type: "text", default: "default-title" },
    priority: { type: "number", default: 7 },
    isDone: { type: "boolean", default: false },
  };
  const payout = actionForm(
    "payout",
    {
      title: { type: "text", default: "default-title" },
      iban: { type: "text", default: "own-iban" },
      secret: { type: "text", sensitive: true },
    },
    { urlPrefillFields: ["title", "secret"] },
  );
  const approve = actionForm("approve", defaults, { urlPrefillFields: Object.keys(defaults) });

  // A rowAction kind=navigate sets `?taskId=r1`; the actionForm prefills from it.
  test.each<[string, ActionFormScreenDefinition, Record<string, string>, Record<string, string>]>([
    [
      "overrides field defaults",
      approve,
      { title: "Pre-filled", priority: "9", isDone: "true" },
      { title: "Pre-filled", priority: "9" },
    ],
    [
      "an invalid number falls back to the default",
      approve,
      { priority: "not-a-number" },
      { title: "default-title", priority: "7" },
    ],
    [
      "a crafted link never fills a sensitive or undeclared field",
      payout,
      { title: "declared", iban: "attacker-iban", secret: "leak" },
      { title: "declared", iban: "own-iban", secret: "" },
    ],
    [
      "handoff values as URL params stay out",
      payout,
      { iban: "DE-from-agent", agentPrefill: "1" },
      { title: "default-title", iban: "own-iban", secret: "" },
    ],
  ])("from the URL: %s", (_name, form, searchParams, expected) => {
    mountTasks(form, { nav: { searchParams } });
    expect(valuesOf(expected)).toEqual(expected);
  });

  /** Mounts a button that hands `values` over to the form, then clicks it. */
  async function handOff(form: ActionFormScreenDefinition, values: object, data?: object) {
    const view = mountTasks(form, {
      data,
      frame: (view) => (
        <HandOff screenId={form.id} values={{ ...values }}>
          {view}
        </HandOff>
      ),
    });
    await press("open-screen");
    return view;
  }

  test("useNavigateWithInitialValues hands values over, the URL stays untouched", async () => {
    await handOff(payout, { iban: "DE-from-agent", secret: "leak" });
    await screen.findByTestId("field-iban");
    const expected = { iban: "DE-from-agent", secret: "" };
    expect(valuesOf(expected)).toEqual(expected);
    expect(screen.getByTestId("search-param-writes").textContent).toBe("0");
  });

  test("a handoff with load.idParam loads, only the loaded values fill the form", async () => {
    const leaseNote = actionForm(
      "lease-note",
      { reason: { type: "text" }, note: { type: "text" }, leaseId: { type: "text" } },
      {
        layout: { sections: [{ title: "x", fields: ["reason", "note"] }] },
        load: { query: "tasks:query:lease:detail", idParam: "leaseId", passPrefill: true },
      },
    );
    const values = { leaseId: "L1", reason: "x", note: "from-handoff" };
    const stored = { reason: "loaded reason", note: "loaded note" };
    const { queries } = await handOff(leaseNote, values, stored);

    await waitFor(() => expect(valuesOf(stored)).toEqual(stored));
    expect(queries[0]).toEqual({ type: "tasks:query:lease:detail", payload: values });
  });
});

function UpdateTimeline(props: { initialValues?: Readonly<Record<string, unknown>> }) {
  return <div data-testid="update-timeline">{String(props.initialValues?.["title"])}</div>;
}

type HandOffProps = {
  readonly screenId: string;
  readonly values: Record<string, unknown>;
  readonly children: ReactNode;
};

/** Shows a button until it is clicked, then the screen it navigates to. */
function HandOff({ screenId, values, children }: HandOffProps) {
  const [current, setCurrent] = useState("home");
  const [searchParamWrites, setSearchParamWrites] = useState(0);
  const nav = createStubNav({
    route: { screenId: current },
    navigate: (target) => setCurrent("screenId" in target ? target.screenId : "elsewhere"),
    setSearchParams: () => setSearchParamWrites((count) => count + 1),
  });
  return (
    <NavProvider value={nav}>
      <output data-testid="search-param-writes">{searchParamWrites}</output>
      {current === screenId ? children : <OpenScreen screenId={screenId} values={values} />}
    </NavProvider>
  );
}

function OpenScreen({ screenId, values }: Omit<HandOffProps, "children">) {
  const navigateWithInitialValues = useNavigateWithInitialValues();
  const open = () => navigateWithInitialValues({ screenId }, values);
  return <button type="button" data-testid="open-screen" onClick={open} />;
}
