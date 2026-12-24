// What stands in the fields of an entityEdit form when it opens, and which of them a save sends.

import { afterEach, beforeEach, describe, expect, setSystemTime, test } from "bun:test";
import type { EntityDefinition } from "@cosmicdrift/kumiko-framework/ui-types";
import { type ReactNode, useState } from "react";
import { createStubNav } from "../../testing.ts";
import { act, fireEvent, screen, waitFor } from "../../web/__tests__/test-utils.tsx";
import { NavProvider, useNavigateWithInitialValues } from "../nav.tsx";
import {
  editScreen,
  input,
  type ScreenSetup,
  shown,
  showScreen,
  textField,
} from "./_screen-stage.tsx";

const shownValue = (field: string) => shown.inputs[field]?.value;

const button = (name: string) => screen.findByRole("button", { name });
const queryButton = (name: string) => screen.queryByRole("button", { name });

/** Submits the form and returns the diff the update sends. */
async function submittedChanges({ dispatcher }: ReturnType<typeof showScreen>): Promise<unknown> {
  await waitFor(() => expect(shown.form).toBeDefined());
  act(() => shown.form?.onSubmit?.());
  await waitFor(() => expect(dispatcher.sent).toHaveLength(1));
  return Reflect.get(Object(dispatcher.sent[0]?.payload), "changes");
}

function Opener({ values }: { readonly values: Record<string, unknown> }): ReactNode {
  const open = useNavigateWithInitialValues();
  return (
    <button type="button" onClick={() => open({ screenId: "rent-edit" }, values)}>
      open
    </button>
  );
}
function OpensByHandoff({
  values,
  children,
}: {
  readonly values: Record<string, unknown>;
  readonly children: ReactNode;
}): ReactNode {
  const [screenId, setScreenId] = useState("home");
  const nav = createStubNav({
    route: { screenId },
    navigate: (target) => setScreenId("screenId" in target ? target.screenId : "home"),
    setSearchParams: () => {
      throw new Error("the handoff must not write the query string");
    },
  });
  return (
    <NavProvider value={nav}>
      {screenId === "rent-edit" ? children : <Opener values={values} />}
    </NavProvider>
  );
}

describe("entityEdit create: values of the link that opened it", () => {
  const entity: Partial<EntityDefinition> = {
    fields: {
      name: textField,
      floorCount: { type: "number", required: false, sortable: false },
      ownerEmail: textField,
      accessCode: { ...textField, sensitive: true },
    },
  };
  const fields = ["name", "floorCount", "ownerEmail", "accessCode"];
  const empty = { name: "", floorCount: "", ownerEmail: "", accessCode: "" };
  const shownValues = () => Object.fromEntries(fields.map((field) => [field, shownValue(field)]));

  test.each<[string, string[] | undefined, Record<string, string>, Record<string, unknown>]>([
    [
      "fields in urlPrefillFields take their search param, a number as a number",
      ["name", "floorCount"],
      { name: "Erdgeschoss", floorCount: "3" },
      { name: "Erdgeschoss", floorCount: 3 },
    ],
    ["without a search param the field stays empty", ["name"], {}, {}],
    [
      "a crafted link cannot fill a field outside urlPrefillFields",
      ["name"],
      { name: "Erdgeschoss", ownerEmail: "attacker@example.com" },
      { name: "Erdgeschoss" },
    ],
    [
      "a screen without urlPrefillFields takes nothing from the URL",
      undefined,
      { name: "Erdgeschoss" },
      {},
    ],
    [
      "a sensitive field stays empty even when urlPrefillFields names it",
      ["accessCode"],
      { accessCode: "1234" },
      {},
    ],
  ])("%s", (_name, urlPrefillFields, url, filled) => {
    showScreen(editScreen({ fields, ...(urlPrefillFields && { urlPrefillFields }) }), {
      entity,
      url,
    });
    expect(shownValues()).toEqual({ ...empty, ...filled });
  });

  test("handed-off values fill fields outside urlPrefillFields, never a sensitive one", async () => {
    const handedOff = { ownerEmail: "owner@example.com", floorCount: "2", accessCode: "1234" };
    showScreen(editScreen({ fields, urlPrefillFields: [] }), {
      entity,
      frame: (view) => <OpensByHandoff values={handedOff}>{view}</OpensByHandoff>,
    });
    fireEvent.click(await button("open"));
    expect(shownValues()).toEqual({
      ...empty,
      ownerEmail: "owner@example.com",
      floorCount: 2,
    });
  });
});

describe("entityEdit prefill", () => {
  // 23:30 UTC is already the next day in Berlin.
  beforeEach(() => setSystemTime(new Date("2026-03-10T23:30:00Z")));
  afterEach(() => setSystemTime());

  const open = (timeZone: string | undefined, setup: ScreenSetup = {}) =>
    showScreen(
      editScreen({
        fields: [
          { field: "inspector", prefill: { kind: "currentUser", property: "displayName" } },
          { field: "day", prefill: { kind: "today" } },
        ],
      }),
      {
        entity: { fields: { inspector: textField, day: { type: "date", required: false } } },
        user: {
          id: "u1",
          email: "ines@example.com",
          displayName: "Ines Prüfer",
          ...(timeZone && { timeZone }),
        },
        ...setup,
      },
    );

  test.each([
    ["the user's zone", "Europe/Berlin", "2026-03-11"],
    ["without one the zone of the locale resolver", undefined, "2026-03-10"],
  ])("create fills in the user's name and today in %s", (_whose, timeZone, today) => {
    open(timeZone);
    expect([shownValue("inspector"), shownValue("day")]).toStrictEqual(["Ines Prüfer", today]);
  });

  test("the update form shows the stored values and never prefills", async () => {
    open("Europe/Berlin", {
      entityId: "p1",
      data: { id: "p1", version: 1, inspector: "", day: "" },
    });
    await input("inspector");
    expect([shownValue("inspector"), shownValue("day")]).toStrictEqual(["", ""]);
  });
});

describe("entityEdit update: untouched jsonb and embedded fields survive a save", () => {
  const open = () =>
    showScreen(editScreen({ fields: ["name", "extra", "meta"] }), {
      entity: {
        fields: {
          name: textField,
          extra: { type: "jsonb" },
          meta: { type: "embedded", schema: { note: { type: "text" } } },
        },
      },
      entityId: "w1",
      data: { id: "w1", version: 3, name: "Old", extra: { a: 1 }, meta: { note: "keep me" } },
    });

  test("saving another field sends only that field, no copy of extra or meta", async () => {
    const view = open();
    const name = await input("name");
    if (name.kind !== "text") throw new Error("expected a text input for the name field");
    act(() => name.onChange("New"));
    expect(await submittedChanges(view)).toEqual({ name: "New" });
  });

  test("saving without any edit sends an empty diff", async () => {
    expect(await submittedChanges(open())).toEqual({});
  });
});

// The server sends a writeOnly value as `true` (set) or `null` (empty), never the secret itself.
describe("entityEdit writeOnly field", () => {
  const MARKER = "•••••••••• set";
  const REMOVE = "Remove stored value";

  function open(required = false) {
    return showScreen(editScreen({ fields: ["name", "apiKey"] }), {
      entity: {
        fields: {
          name: textField,
          apiKey: { ...textField, required, sensitive: true, writeOnly: true },
        },
      },
      entityId: "w1",
      data: { id: "w1", version: 3, name: "Widget", apiKey: true },
    });
  }
  async function openReplace(required?: boolean) {
    const view = open(required);
    fireEvent.click(await button("Replace"));
    await input("apiKey");
    return view;
  }
  const apiKeyInput = () => screen.getByLabelText<HTMLInputElement>("apiKey");

  test("a set value shows the marker; Replace opens an empty input that keeps it", async () => {
    const view = open();
    await screen.findByText(MARKER);
    expect(shown.inputs["apiKey"]).toBeUndefined();
    fireEvent.click(await button("Replace"));
    expect(await input("apiKey")).toMatchObject({
      kind: "password",
      value: "",
      placeholder: "Set — leave empty to keep it",
    });
    expect(await submittedChanges(view)).toEqual({});
  });

  test("Undo cancels a pending removal", async () => {
    const view = await openReplace();
    fireEvent.click(await button(REMOVE));
    const undo = await button("Undo");
    expect(apiKeyInput().placeholder).toBe("Removed on save");
    expect(apiKeyInput().disabled).toBe(true);
    fireEvent.click(undo);
    await screen.findByText(MARKER);
    expect(queryButton("Undo")).toBeNull();
    expect(await submittedChanges(view)).toEqual({});
  });

  test("Remove then save sends null", async () => {
    const view = await openReplace();
    fireEvent.click(await button(REMOVE));
    await button("Undo");
    // Both are icon buttons inside the field, no text button stands below it.
    expect(screen.queryByText("Undo")).toBeNull();
    expect(screen.queryByText(REMOVE)).toBeNull();
    expect(await submittedChanges(view)).toEqual({ apiKey: null });
  });

  test("typing a new value sends the string", async () => {
    const view = await openReplace();
    const apiKey = shown.inputs["apiKey"];
    if (apiKey?.kind !== "password") throw new Error("expected a masked input for apiKey");
    act(() => apiKey.onChange("sk-new"));
    expect(await submittedChanges(view)).toEqual({ apiKey: "sk-new" });
  });

  test("a required set field offers no Remove and counts as filled", async () => {
    const view = await openReplace(true);
    expect(queryButton(REMOVE)).toBeNull();
    expect(await submittedChanges(view)).toEqual({});
  });
});
