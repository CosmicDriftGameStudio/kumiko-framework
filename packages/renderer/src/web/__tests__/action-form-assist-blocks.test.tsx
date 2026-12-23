// actionForm info band, label badges, chip multi-select and aiAssist.contextFields.

import { afterEach, describe, expect, jest, test } from "bun:test";
import type {
  ActionFormScreenDefinition,
  EntityDefinition,
  EntityEditScreenDefinition,
  EntityListScreenDefinition,
} from "@cosmicdrift/kumiko-framework/ui-types";
import { act } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { DispatcherProvider, REFERENCE_SEARCH_DEBOUNCE_MS, RenderEdit } from "../../index.ts";
import {
  createMockDispatcher,
  type MockQueryHandler,
  mountScreen,
  render,
  screen,
  waitFor,
} from "./test-utils.tsx";

const replyForm = (extra: Partial<ActionFormScreenDefinition>): ActionFormScreenDefinition => ({
  id: "reply",
  type: "actionForm",
  handler: "swap:write:reply",
  fields: { text: { type: "longText" } },
  layout: { sections: [{ fields: ["text"] }] },
  ...extra,
});

describe("actionForm infoBand and fieldBadges", () => {
  test("the band shows above the fields and the badge sits next to the label", async () => {
    const texts: Record<string, string> = {
      "reply.band": "The AI prepared everything",
      "reply.badge": "Price source open",
    };
    const form = replyForm({
      infoBand: "reply.band",
      fieldBadges: { text: { label: "reply.badge", tone: "warn" } },
    });
    mountScreen(form, { appFeatures: [], translate: (key) => texts[key] ?? key });
    const band = await screen.findByTestId("kumiko-screen-action-form-info-band");
    expect(band.textContent).toContain("The AI prepared everything");
    expect(screen.getByTestId("field-badge-text").textContent).toBe("Price source open");
  });
});

const askScreen = (
  id: string,
  assist: Record<string, unknown>,
  before: readonly { field: string }[] = [{ field: "kinds" }],
): EntityEditScreenDefinition =>
  ({
    id,
    type: "entityEdit",
    entity: "ask",
    layout: {
      sections: [
        {
          title: "Ask",
          fields: [
            ...before,
            {
              field: "note",
              aiAssist: { query: "demo:query:draft", resultField: "message", ...assist },
            },
          ],
        },
      ],
    },
  }) as EntityEditScreenDefinition;

const shorterChips = [{ label: "Shorter", params: { style: "short" } }];

const SCREEN = askScreen("demo:screen:ask", { contextFields: ["kinds"], chips: shorterChips });

const entityWithChips = {
  fields: {
    note: { type: "longText" },
    kinds: { type: "multiSelect", options: ["front", "back", "label"], display: "chips" },
  },
} as unknown as EntityDefinition;

/** RenderEdit on the ask screen; `calls` records every AI query. */
function renderAsk(
  initial: Record<string, unknown>,
  options: {
    readonly definition?: EntityEditScreenDefinition;
    readonly entity?: EntityDefinition;
    readonly answer?: (call: number) => unknown;
  } = {},
) {
  const { definition = SCREEN, entity = entityWithChips } = options;
  const { answer = () => ({ message: "Draft" }) } = options;
  const calls: { type: string; payload: unknown }[] = [];
  const query: MockQueryHandler = async (type: string, payload: unknown) => {
    calls.push({ type, payload });
    return { isSuccess: true, data: answer(calls.length) };
  };
  render(
    <DispatcherProvider dispatcher={createMockDispatcher({ query })}>
      <RenderEdit
        screen={definition}
        entity={entity}
        featureName="demo"
        initial={initial}
        writeCommand="ask:create"
      />
    </DispatcherProvider>,
  );
  return calls;
}

const chip = (name: RegExp) => screen.getByRole("button", { name });
const noteText = () =>
  (screen.getByTestId("field-note").querySelector("textarea") as HTMLTextAreaElement).value;
const fakeTimerUser = () => userEvent.setup({ advanceTimers: jest.advanceTimersByTime });
const passDebounce = () =>
  act(() => {
    jest.advanceTimersByTime(REFERENCE_SEARCH_DEBOUNCE_MS + 150);
  });

describe("multiSelect display chips and aiAssist.contextFields", () => {
  test("toggling a chip shows a check, and re-runs the AI query with the selection", async () => {
    const calls = renderAsk(
      { note: "", kinds: ["front"] },
      { answer: (call) => ({ message: `Draft ${call}` }) },
    );
    const user = userEvent.setup();
    expect(chip(/front/).querySelector("svg")).not.toBeNull();
    expect(chip(/front/).textContent).not.toContain("✓");
    expect(calls).toHaveLength(0);

    await user.click(chip(/back/));

    await waitFor(() => expect(calls).toHaveLength(1));
    expect(calls[0]).toEqual({
      type: "demo:query:draft",
      payload: { kinds: ["front", "back"] },
    });
    expect(chip(/back/).querySelector("svg")).not.toBeNull();
    await waitFor(() => expect(noteText()).toBe("Draft 1"));
  });

  describe("with fake timers", () => {
    afterEach(() => {
      jest.useRealTimers();
    });

    test("a changed context never replaces text the user wrote", async () => {
      jest.useFakeTimers();
      const calls = renderAsk({ note: "my own text", kinds: ["front"] });

      await fakeTimerUser().click(chip(/back/));

      await waitFor(() => expect(chip(/back/).querySelector("svg")).not.toBeNull());
      passDebounce();
      expect(calls).toHaveLength(0);
      expect(noteText()).toBe("my own text");
    });

    test("a null note counts as empty, so a changed context regenerates it once", async () => {
      jest.useFakeTimers();
      const calls = renderAsk({ note: null, kinds: ["front"] });

      await fakeTimerUser().click(chip(/back/));
      passDebounce();

      await waitFor(() => expect(calls).toHaveLength(1));
      expect(calls[0]?.payload).toEqual({ kinds: ["front", "back"] });
    });
  });

  test("a stored value outside the options survives a chip click", async () => {
    const calls = renderAsk({ note: "", kinds: ["legacy", "front"] });

    await userEvent.setup().click(chip(/back/));

    await waitFor(() => expect(calls).toHaveLength(1));
    expect(calls[0]?.payload).toEqual({ kinds: ["front", "back", "legacy"] });
  });
});

describe("aiAssist autoRun false", () => {
  afterEach(() => {
    jest.useRealTimers();
  });

  test("context change sends no request; the typed instruction does, with context", async () => {
    jest.useFakeTimers();
    const manual = askScreen("demo:screen:ask", {
      contextFields: ["kinds"],
      autoRun: false,
      prompt: { param: "instruction" },
    });
    const calls = renderAsk({ note: "", kinds: ["front"] }, { definition: manual });
    const user = fakeTimerUser();

    await user.click(chip(/back/));
    passDebounce();
    expect(calls).toHaveLength(0);

    await user.type(screen.getByTestId("field-ai-prompt-note"), "friendlier");
    await user.keyboard("{Enter}");
    await waitFor(() => expect(calls).toHaveLength(1));
    expect(calls[0]?.payload).toEqual({ kinds: ["front", "back"], instruction: "friendlier" });
  });
});

describe("actionForm summary.paramsFromLoad", () => {
  test("a placeholder is filled from a load field that is not a form field", async () => {
    const form = replyForm({
      load: { query: "swap:query:request:detail" },
      summary: { title: "summary.title", paramsFromLoad: ["buyerName"] },
    });
    mountScreen(form, {
      appFeatures: [],
      data: { text: "", buyerName: "Marta" },
      entityId: "r1",
      translate: (key, params) =>
        key === "summary.title" ? `Reply to ${params?.["buyerName"]}` : key,
    });
    await screen.findByText("Reply to Marta");
  });
});

describe("actionForm load.passPrefill", () => {
  async function loadPayloads(passPrefill: boolean): Promise<unknown[]> {
    const loads: unknown[] = [];
    const form: ActionFormScreenDefinition = {
      id: "pick-form",
      type: "actionForm",
      handler: "fleet:write:pick",
      fields: { vehicleId: { type: "text" }, note: { type: "text" } },
      layout: { sections: [{ fields: ["note"] }] },
      load: { query: "fleet:query:pick:load", ...(passPrefill && { passPrefill: true }) },
    };
    const list: EntityListScreenDefinition = {
      id: "trip-list",
      type: "entityList",
      entity: "trip",
      columns: ["title"],
      rowActions: [
        {
          kind: "drawer",
          id: "pick",
          label: "Pick",
          screen: "pick-form",
          params: { map: { id: "id", vehicleId: "id" } },
        },
      ],
    };
    const query: MockQueryHandler = async (type: string, payload: unknown) => {
      if (type === "fleet:query:pick:load") {
        loads.push(payload);
        return { isSuccess: true, data: { note: "" } };
      }
      const rows = [{ id: "r1", title: "Alpha" }];
      return { isSuccess: true, data: { rows, nextCursor: null } };
    };
    mountScreen(list, {
      appFeatures: [],
      server: { query },
      feature: {
        entities: { trip: { fields: { title: { type: "text" } } } as never },
        screens: [form],
      },
    });
    await userEvent.setup().click(await screen.findByTestId("row-r1-action-pick"));
    await waitFor(() => expect(loads.length).toBeGreaterThan(0));
    return loads;
  }

  test("the drawer's prefill values travel in the load payload", async () => {
    const loads = await loadPayloads(true);
    expect(loads[0]).toMatchObject({ vehicleId: "r1" });
  });

  test("without the opt-in the load payload stays as before", async () => {
    const loads = await loadPayloads(false);
    expect(loads[0]).not.toHaveProperty("vehicleId");
  });
});

describe("aiAssist.noteField", () => {
  test("note shows under the field; goes away with the next result without one", async () => {
    const definition = askScreen(
      "demo:screen:note",
      { noteField: "hint", chips: shorterChips },
      [],
    );
    renderAsk(
      { note: "" },
      {
        definition,
        entity: { fields: { note: { type: "longText" } } } as never,
        answer: (call) =>
          call === 1 ? { message: "Draft", hint: "Could not rewrite" } : { message: "Draft 2" },
      },
    );
    const user = userEvent.setup();
    await user.click(screen.getByTestId("field-ai-chip-note-0"));
    const note = await screen.findByTestId("field-ai-note-note");
    expect(note.textContent).toBe("Could not rewrite");
    await user.click(screen.getByTestId("field-ai-chip-note-0"));
    await waitFor(() => expect(screen.queryByTestId("field-ai-note-note")).toBeNull());
  });
});
