import { afterEach, describe, expect, mock, test } from "bun:test";
import {
  hasUnsavedInput,
  registerUnsavedInputSource,
  requestLeave,
  requestTabSwitch,
  setLeaveConfirmer,
} from "../leave-guard.ts";

const cleanups: (() => void)[] = [];
afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup();
});

describe("leave guard registry", () => {
  test("reports unsaved input while any registered source is dirty", () => {
    let secondDirty = false;
    cleanups.push(registerUnsavedInputSource(() => false));
    cleanups.push(registerUnsavedInputSource(() => secondDirty));
    expect(hasUnsavedInput()).toBe(false);
    secondDirty = true;
    expect(hasUnsavedInput()).toBe(true);
  });

  test("unregistering removes the source", () => {
    const unregister = registerUnsavedInputSource(() => true);
    expect(hasUnsavedInput()).toBe(true);
    unregister();
    expect(hasUnsavedInput()).toBe(false);
  });

  test("requestLeave proceeds immediately when nothing is dirty", () => {
    const confirmer = mock(() => {});
    cleanups.push(setLeaveConfirmer(confirmer));
    const proceed = mock(() => {});
    requestLeave(proceed);
    expect(proceed).toHaveBeenCalledTimes(1);
    expect(confirmer).not.toHaveBeenCalled();
  });

  test("requestLeave defers to the confirmer when dirty and leaves the decision to it", () => {
    let decision: { proceed: () => void; cancel: () => void } | undefined;
    cleanups.push(
      setLeaveConfirmer((d) => {
        decision = d;
      }),
    );
    cleanups.push(registerUnsavedInputSource(() => true));
    const proceed = mock(() => {});
    const cancel = mock(() => {});
    requestLeave(proceed, cancel);
    expect(proceed).not.toHaveBeenCalled();
    decision?.cancel();
    expect(cancel).toHaveBeenCalledTimes(1);
    expect(proceed).not.toHaveBeenCalled();
    decision?.proceed();
    expect(proceed).toHaveBeenCalledTimes(1);
  });

  test("a leave requested while a confirmed leave runs does not ask again", () => {
    const confirmer = mock((d: { proceed: () => void; cancel: () => void }) => d.proceed());
    cleanups.push(setLeaveConfirmer(confirmer));
    cleanups.push(registerUnsavedInputSource(() => true));
    const inner = mock(() => {});
    requestLeave(() => requestLeave(inner));
    expect(inner).toHaveBeenCalledTimes(1);
    expect(confirmer).toHaveBeenCalledTimes(1);
  });

  test("a tab switch asks only about input the tab takes with it", () => {
    const confirmer = mock(() => {});
    cleanups.push(setLeaveConfirmer(confirmer));
    cleanups.push(registerUnsavedInputSource(() => true, { outlivesTabSwitch: true }));
    const proceed = mock(() => {});
    requestTabSwitch(proceed);
    expect(proceed).toHaveBeenCalledTimes(1);
    expect(confirmer).not.toHaveBeenCalled();
    cleanups.push(registerUnsavedInputSource(() => true));
    requestTabSwitch(proceed);
    expect(proceed).toHaveBeenCalledTimes(1);
    expect(confirmer).toHaveBeenCalledTimes(1);
  });

  test("the confirmer gets a source's own question only while every dirty source has one", () => {
    const question = { title: "T", body: "B", confirm: "Leave", cancel: "Stay" };
    const confirmer = mock((_decision: { question?: typeof question | undefined }) => {});
    cleanups.push(setLeaveConfirmer(confirmer));
    cleanups.push(registerUnsavedInputSource(() => true, { question }));
    cleanups.push(registerUnsavedInputSource(() => false));
    requestLeave(() => {});
    expect(confirmer.mock.lastCall?.[0].question).toEqual(question);

    cleanups.push(registerUnsavedInputSource(() => true));
    requestLeave(() => {});
    expect(confirmer.mock.lastCall?.[0].question).toBeUndefined();
  });

  test("without a mounted dialog host a dirty leave is not blocked", () => {
    cleanups.push(registerUnsavedInputSource(() => true));
    const proceed = mock(() => {});
    requestLeave(proceed);
    expect(proceed).toHaveBeenCalledTimes(1);
  });
});
