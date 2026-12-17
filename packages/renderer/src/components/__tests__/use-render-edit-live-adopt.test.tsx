import { describe, expect, test } from "bun:test";
import { act, renderHook } from "@testing-library/react";
import { createFormController } from "../../headless/index.ts";
import { useRenderEditLiveAdopt } from "../use-render-edit-live-adopt.ts";

type Lease = { readonly tenant: string; readonly rent: number };

function setup(initial: Lease) {
  const controller = createFormController<Lease>({ initial });
  const hook = renderHook(
    ({ record }: { readonly record: Lease }) => useRenderEditLiveAdopt(controller, record, true),
    { initialProps: { record: initial } },
  );
  return { controller, hook };
}

describe("a save refused because the record moved on", () => {
  test("newer record and settled refetch in one commit: the conflict is shown, nothing is saved again", async () => {
    const { controller, hook } = setup({ tenant: "Albers", rent: 900 });
    let retries = 0;
    act(() => controller.setField("rent", 950));
    act(() => hook.result.current.beginConflictMerge(() => void retries++));

    await act(async () => {
      hook.result.current.finishConflictMerge();
      hook.rerender({ record: { tenant: "Albers", rent: 990 } });
    });

    expect(retries).toBe(0);
    expect(hook.result.current.conflicts).toEqual({ rent: 990 });
    expect(controller.getSnapshot().values.rent).toBe(950);
  });

  test("an identical answer saves exactly once more", async () => {
    const { controller, hook } = setup({ tenant: "Albers", rent: 900 });
    let retries = 0;
    act(() => controller.setField("rent", 950));
    act(() => hook.result.current.beginConflictMerge(() => void retries++));

    await act(async () => hook.result.current.finishConflictMerge());

    expect(retries).toBe(1);
  });
});
