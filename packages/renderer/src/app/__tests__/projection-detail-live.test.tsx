// When the shown record of a projectionDetail loads again, and what a reload must not touch:
// the related lists on an unchanged answer, and unsent input after a neighbouring form's submit.

import { afterEach, beforeEach, describe, expect, jest, test } from "bun:test";
import { renderHook } from "@testing-library/react";
import type { ReactNode } from "react";
import { DispatcherProvider } from "../../context/dispatcher-context.tsx";
import { LIVE_REFETCH_COALESCE_MS } from "../../hooks/live-refetch-scheduler.ts";
import { useQuery } from "../../hooks/use-query.ts";
import type { CorePrimitives } from "../../primitives.tsx";
import {
  LIVE_RESYNC_EVENT_TYPE,
  type LiveEvent,
  LiveEventsProvider,
} from "../../sse/live-events.tsx";
import { createMockDispatcher, createStubNav } from "../../testing.ts";
import {
  act,
  fireEvent,
  type MountScreenOptions,
  screen,
  waitFor,
  within,
} from "../../web/__tests__/test-utils.tsx";
import { useProjectionDetailData } from "../use-projection-detail-data.ts";
import { detailScreen, showScreen, textField } from "./_screen-stage.tsx";

describe("projectionDetail live", () => {
  beforeEach(() => {
    jest.useFakeTimers();
  });
  afterEach(() => {
    jest.useRealTimers();
  });

  const definition = detailScreen({ query: "readiness:query:probe-run:latest", singleton: true });
  const advance = (ms: number) =>
    act(async () => {
      jest.advanceTimersByTime(ms);
    });

  /** The detail's data hook next to a second hook on the same query. */
  async function openRun(okCount: (call: number) => number) {
    let calls = 0;
    let renders = 0;
    const listeners = new Map<string, (event: LiveEvent) => void>();
    const dispatcher = createMockDispatcher({
      query: async () => {
        calls += 1;
        return { isSuccess: true, data: { id: "r1", okCount: okCount(calls) } as never };
      },
    });
    const nav = createStubNav();
    const { result } = renderHook(
      () => {
        renders += 1;
        const sibling = useQuery(definition.query, {});
        return {
          ...useProjectionDetailData({ screen: definition, nav, effectiveEntityId: undefined }),
          sibling,
        };
      },
      {
        wrapper: ({ children }: { readonly children: ReactNode }) => (
          <DispatcherProvider dispatcher={dispatcher}>
            <LiveEventsProvider
              value={(entity, listener) => {
                listeners.set(entity, listener);
                return () => listeners.delete(entity);
              }}
            >
              {children}
            </LiveEventsProvider>
          </DispatcherProvider>
        ),
      },
    );
    await advance(0);
    const emit = async (entity: string) => {
      listeners.get(entity)?.({
        type: entity,
        data: {
          aggregateType: entity,
          eventType: LIVE_RESYNC_EVENT_TYPE,
          createdAt: "2026-01-01T00:00:00.000Z",
        },
      });
      await advance(LIVE_REFETCH_COALESCE_MS);
    };
    return { result, emit, calls: () => calls, renders: () => renders };
  }

  test.each<[string, (run: Awaited<ReturnType<typeof openRun>>) => Promise<unknown>]>([
    ["an entity event", ({ emit }) => emit("probe-run")],
    ["a reload after a write", ({ result }) => act(() => result.current.reloadDetail())],
  ])("%s refetches the record and reloads the related lists once", async (_what, trigger) => {
    const run = await openRun((call) => call);
    expect(run.result.current.reloadNonce).toBe(0);
    await trigger(run);
    expect(run.calls()).toBe(2);
    expect(run.result.current.detailQuery.data).toEqual({ id: "r1", okCount: 2 });
    expect(run.result.current.reloadNonce).toBe(1);
  });

  test("a live answer that equals the shown record redraws nothing", async () => {
    const { result, emit, calls, renders } = await openRun(() => 1);
    const shownRecord = result.current.detailQuery.data;
    const rendersBefore = renders();
    await emit("probe-run");
    expect(calls()).toBe(2);
    expect(result.current.detailQuery.data).toBe(shownRecord);
    expect(result.current.reloadNonce).toBe(0);
    expect(renders()).toBe(rendersBefore);
  });

  test("a record another hook on the same query loads reseeds the form", async () => {
    const { result } = await openRun((call) => call);
    expect(result.current.reloadNonce).toBe(0);
    await act(() => result.current.sibling.refetch());
    expect(result.current.detailQuery.data).toEqual({ id: "r1", okCount: 2 });
    expect(result.current.reloadNonce).toBe(1);
  });
});

/** Real text inputs, and sections that keep their own submit button. */
const typingPrimitives: Partial<CorePrimitives> = {
  Input: (props) =>
    props.kind === "text" ? (
      <input
        aria-label={props.name}
        value={props.value}
        onChange={(event) => props.onChange(event.target.value)}
      />
    ) : null,
  Section: ({ testId, children, actions }) => (
    <div data-testid={testId}>
      {children}
      {actions}
    </div>
  ),
  Card: ({ children, slots }) => (
    <>
      {children}
      {slots?.footer}
    </>
  ),
};

// Remounting the form instead would silently drop what the user typed in the other section.
describe("projectionDetail writeForm submit", () => {
  const NOTES = "app:query:rent:notes";
  const noteForm = (title: string, field: string) =>
    ({
      kind: "writeForm",
      title,
      columns: 1,
      handler: `app:write:${field}`,
      fieldDefs: { [field]: textField },
      fields: [field],
    }) as const;

  const typed = (label: string) => screen.getByLabelText<HTMLInputElement>(label);
  const type = (label: string, value: string) =>
    fireEvent.change(typed(label), { target: { value } });
  const infoText = () => screen.getByTestId("section-Info").textContent;

  test("resets its section, keeps other input, reloads record and related list", async () => {
    let name = "Original";
    const server: MountScreenOptions["server"] = {
      write: () => {
        name = "Renamed";
        return { isSuccess: true, data: {} };
      },
    };
    const definition = detailScreen({
      layout: {
        sections: [
          { title: "Info", fields: ["name"] },
          noteForm("Note A", "noteA"),
          noteForm("Note B", "noteB"),
          {
            kind: "relatedList",
            title: "Notes",
            query: NOTES,
            parentParam: "rentId",
            columns: ["text"],
          },
        ],
      },
    });
    const { dispatcher, queries } = showScreen(definition, {
      entityId: "rent-1",
      server,
      primitives: typingPrimitives,
      answers: {
        "app:query:rent:detail": () => ({ id: "rent-1", name }),
        [NOTES]: [],
      },
    });
    const notesLoads = () => queries.filter((query) => query.type === NOTES);
    await waitFor(() => expect(notesLoads()).toHaveLength(1));
    expect(notesLoads()[0]?.payload).toMatchObject({ rentId: "rent-1" });
    expect(infoText()).toBe("Original");
    type("noteA", "first");
    type("noteB", "unsent");
    expect(typed("noteA").value).toBe("first");

    const section = within(screen.getByTestId("write-form-Note A"));
    fireEvent.click(section.getByTestId("write-form-section-submit"));
    await waitFor(() => expect(infoText()).toBe("Renamed"));
    expect(dispatcher.sent).toEqual([{ type: "app:write:noteA", payload: { noteA: "first" } }]);
    expect(typed("noteA").value).toBe("");
    expect(typed("noteB").value).toBe("unsent");
    await waitFor(() => expect(notesLoads()).toHaveLength(2));
  });
});
