import { afterEach, describe, expect, test } from "bun:test";
import { render } from "@testing-library/react";
import { type ReactNode, StrictMode } from "react";
import { registerUnsavedInputSource, requestLeave, setLeaveConfirmer } from "../../leave-guard.ts";
import type { NavApi, NavTarget } from "../nav.tsx";
import { NavProvider } from "../nav.tsx";
import {
  navigateToReturn,
  navigateWithReturnTo,
  type ReturnHost,
  useCarriedReturnInput,
  useReturnTarget,
} from "../return-to.tsx";

const host: ReturnHost = { screenId: "letter-send", entityId: "lease-1" };
const editor = { screenId: "draft-editor", entityId: "draft-1" };

function fakeNav(searchParams: Readonly<Record<string, string>> = {}): NavApi {
  return {
    route: undefined,
    navigate: (_target: NavTarget) => {},
    replace: () => {},
    hrefFor: () => "",
    searchParams,
    setSearchParams: () => {},
  };
}

function EditorScreen(): ReactNode {
  useReturnTarget("draft-editor");
  return null;
}

let probed: Readonly<Record<string, unknown>> | undefined;
function HostForm(): ReactNode {
  probed = useCarriedReturnInput(host);
  return null;
}

const cleanups: Array<() => void> = [];
afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup();
});

describe("carried host input", () => {
  test("leaving the target any way but the jump back asks, so the carry is not lost silently", () => {
    const questions: number[] = [];
    cleanups.push(setLeaveConfirmer(() => questions.push(1)));
    navigateWithReturnTo(fakeNav(), editor, host, undefined, { envelope: "large" });
    const target = render(
      <NavProvider value={fakeNav({ returnTo: "letter-send/lease-1" })}>
        <EditorScreen />
      </NavProvider>,
    );

    requestLeave(() => {});
    expect(questions).toEqual([1]);

    // The jump back itself does not ask: the carry travels along.
    navigateToReturn(fakeNav({ returnTo: "letter-send/lease-1" }), host);
    expect(questions).toEqual([1]);
    target.unmount();
  });

  test("a declined leave on the way back keeps the carry protected", () => {
    const decisions: Array<() => void> = [];
    cleanups.push(setLeaveConfirmer(({ cancel }) => decisions.push(cancel)));
    navigateWithReturnTo(fakeNav(), editor, host, undefined, { envelope: "large" });
    const otherDirty = registerUnsavedInputSource(() => true);
    cleanups.push(otherDirty);
    render(
      <NavProvider value={fakeNav({ returnTo: "letter-send/lease-1" })}>
        <EditorScreen />
      </NavProvider>,
    );

    navigateToReturn(fakeNav({ returnTo: "letter-send/lease-1" }), host);
    expect(decisions).toHaveLength(1);
    decisions[0]?.();
    otherDirty();
    requestLeave(() => {});
    expect(decisions).toHaveLength(2);
  });

  test("the carry survives StrictMode's double initializer and is consumed once", () => {
    navigateWithReturnTo(fakeNav(), editor, host, undefined, { envelope: "large" });
    navigateToReturn(fakeNav(), host);

    const first = render(
      <StrictMode>
        <HostForm />
      </StrictMode>,
    );
    expect(probed).toEqual({ envelope: "large" });
    first.unmount();

    render(<HostForm />);
    expect(probed).toBeUndefined();
  });
});
