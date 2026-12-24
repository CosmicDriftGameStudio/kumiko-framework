// A screen opened from another one remembers its host in `?returnTo=`: target, the host's own
// query string, and the input typed into a form there (carried in memory, never in the URL).

import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import type { ScreenDefinition } from "@cosmicdrift/kumiko-framework/ui-types";
import { type ReactNode, StrictMode } from "react";
import {
  registerUnsavedInputSource,
  requestLeave,
  requestTabSwitch,
  setLeaveConfirmer,
} from "../../leave-guard.ts";
import { createStubNav } from "../../testing.ts";
import { render } from "../../web/__tests__/test-utils.tsx";
import type { FeatureSchema } from "../feature-schema.ts";
import { NavProvider, type NavTarget } from "../nav.tsx";
import {
  formatReturnTo,
  navigateToReturn,
  navigateWithReturnTo,
  type ReturnHost,
  resolveReturnTarget,
  returnToParams,
  splitReturnTo,
  useCarriedReturnInput,
  useReturnTarget,
} from "../return-to.tsx";

type Url = Readonly<Record<string, string>>;
/** hrefFor maps entity targets to their detail screen, mirroring resolveTarget. */
function recordingNav(searchParams: Url = {}) {
  const navigated: NavTarget[] = [];
  const updated: Readonly<Record<string, string | null>>[] = [];
  const nav = createStubNav({
    navigate: (target) => navigated.push(target),
    hrefFor: (target) =>
      "screenId" in target
        ? `/${[target.screenId, target.entityId].filter((part) => part !== undefined).join("/")}`
        : `/vehicle-detail/${target.id}`,
    searchParams,
    setSearchParams: (updates) => updated.push(updates),
  });
  return { nav, navigated, updated };
}
const navAt = (searchParams?: Url) => recordingNav(searchParams).nav;

const layout = { sections: [{ fields: ["name"] }] };
const screens: ScreenDefinition[] = [
  { id: "token-list", type: "entityList", entity: "token", columns: ["name"] },
  { id: "token-edit", type: "entityEdit", entity: "token", layout },
  { id: "token-detail", type: "projectionDetail", query: "tokens:query:token:detail", layout },
  {
    id: "my-settings",
    type: "projectionDetail",
    query: "tokens:query:settings:mine",
    singleton: true,
    layout,
  },
  {
    id: "token-send",
    type: "actionForm",
    handler: "tokens:write:token:send",
    fields: {},
    layout: { sections: [{ fields: [] }] },
  },
  {
    id: "admin-only",
    type: "custom",
    renderer: { react: "stub" },
    access: { roles: ["Admin"] },
  },
];
const features: FeatureSchema[] = [{ featureName: "tokens", entities: {}, screens }];
const resolve = (raw: string | undefined, roles?: readonly string[]) =>
  resolveReturnTarget(raw, "token-create", features, roles);

describe("resolveReturnTarget", () => {
  test.each<[string, string, ReturnHost]>([
    ["a list", "token-list", { screenId: "token-list" }],
    ["a record's edit form", "token-edit/abc-123", { screenId: "token-edit", entityId: "abc-123" }],
    ["a record page", "token-detail/abc-123", { screenId: "token-detail", entityId: "abc-123" }],
    [
      "an action form of one record",
      "token-send/abc-123",
      { screenId: "token-send", entityId: "abc-123" },
    ],
    ["a singleton page without an id", "my-settings", { screenId: "my-settings" }],
    [
      "an id with an escape that decodes to a safe value",
      "token-edit/abc%41",
      { screenId: "token-edit", entityId: "abc%41" },
    ],
    [
      "a value with host state, which is left out",
      "token-edit/abc?tab=keys",
      { screenId: "token-edit", entityId: "abc" },
    ],
  ])("accepts %s", (_name, raw, target) => {
    expect(resolve(raw)).toEqual(target);
  });

  test.each([
    ["nothing", undefined],
    ["an empty value", ""],
    ["only host state", "?tab=keys"],
    ["an unknown screen", "unknown-screen"],
    ["an unknown screen with host state", "unknown-screen?tab=keys"],
    ["a qualified screen id", "tokens:screen:token-list"],
    ["the own screen", "token-create"],
    ["a protocol-relative URL", "//evil.com"],
    ["a protocol-relative URL with host state", "//evil.com?tab=keys"],
    ["an absolute URL", "https://evil.com"],
    ["an absolute URL with host state", "https://evil.com?tab=keys"],
    ["more than two segments", "a/b/c"],
    ["a trailing slash", "token-list/"],
    ["a leading slash", "/token-list"],
    ["an id on a list", "token-list/abc-123"],
    ["a record page without an id", "token-detail"],
    ["id '..'", "token-edit/.."],
    ["id '..' with host state", "token-edit/..?tab=keys"],
    ["id '.'", "token-edit/."],
    ["an id with '#'", "token-edit/abc#frag"],
    ["an id with a backslash", "token-edit/abc\\def"],
    ["an id with a space", "token-edit/abc def"],
    ["an id that decodes to '..'", "token-edit/%2e%2e"],
    ["an id that decodes to '.'", "token-edit/%2E"],
    ["an id that decodes to a slash", "token-edit/%2Fx"],
    ["an id that decodes to a query", "token-edit/abc%3Fx=1"],
    ["an id that decodes to whitespace", "token-edit/a%20b"],
    ["an id with a malformed escape", "token-edit/%E0%A4%A"],
  ])("rejects %s", (_name, raw) => {
    expect(resolve(raw)).toBeUndefined();
  });

  test("a role-gated screen needs the role, with or without host state", () => {
    expect(resolve("admin-only")).toBeUndefined();
    expect(resolve("admin-only?tab=keys")).toBeUndefined();
    expect(resolve("admin-only", ["Admin"])).toEqual({ screenId: "admin-only" });
  });
});

describe("returnToParams", () => {
  const list = { screenId: "token-list" };
  const record = { screenId: "token-edit", entityId: "abc" };
  const create = { screenId: "token-create" };
  test.each<[string, ReturnHost | undefined, ReturnHost, Url | undefined, Url]>([
    ["no host", undefined, list, undefined, {}],
    ["the host itself", list, list, undefined, {}],
    ["the host itself, same record", record, record, undefined, {}],
    ["another screen", list, create, undefined, { returnTo: "token-list" }],
    ["another screen, from a record", record, create, undefined, { returnTo: "token-edit/abc" }],
    [
      "another screen, with host state",
      list,
      create,
      { tab: "keys" },
      { returnTo: "token-list?tab=keys" },
    ],
  ])("%s", (_name, host, target, state, params) => {
    expect(returnToParams(host, target, state)).toEqual(params);
  });
});

describe("formatReturnTo / splitReturnTo", () => {
  test.each<[string, ReturnHost, Url | undefined, string]>([
    ["no state", { screenId: "token-list" }, undefined, "token-list"],
    ["empty state", { screenId: "token-list" }, {}, "token-list"],
    ["a record", { screenId: "token-edit", entityId: "abc" }, undefined, "token-edit/abc"],
    [
      "an empty value is left out",
      { screenId: "token-list" },
      { q: "", tab: "keys" },
      "token-list?tab=keys",
    ],
    [
      "an over-long state is dropped",
      { screenId: "token-list" },
      { q: "x".repeat(600) },
      "token-list",
    ],
  ])("%s", (_name, host, state, value) => {
    expect(formatReturnTo(host, state)).toBe(value);
  });

  test("host state survives the round trip", () => {
    const state = { tab: "keys", "orders.sort": "name", "orders.dir": "asc" };
    const raw = formatReturnTo({ screenId: "token-detail", entityId: "abc" }, state);
    expect(splitReturnTo(raw)).toEqual({ path: "token-detail/abc", state });
  });

  test("nested hosts come back one level per split", () => {
    const inner = formatReturnTo({ screenId: "token-list" }, { returnTo: "settings" });
    const outer = formatReturnTo({ screenId: "token-edit", entityId: "abc" }, { returnTo: inner });
    expect(splitReturnTo(outer)).toEqual({
      path: "token-edit/abc",
      state: { returnTo: "token-list?returnTo=settings" },
    });
    expect(splitReturnTo(inner)).toEqual({ path: "token-list", state: { returnTo: "settings" } });
  });

  test("a fourth level is dropped, the rest of the state survives", () => {
    const level2 = formatReturnTo({ screenId: "token-detail" }, { returnTo: "settings" });
    const level3 = formatReturnTo({ screenId: "token-list" }, { returnTo: level2 });
    const level4 = formatReturnTo({ screenId: "token-edit" }, { returnTo: level3, tab: "keys" });
    expect(splitReturnTo(level4)).toEqual({ path: "token-edit", state: { tab: "keys" } });
  });
});

describe("navigateWithReturnTo to an entity", () => {
  const vehicle = { entity: "vehicle", id: "abc" };

  test("carries the host with its query string", () => {
    const { nav, navigated, updated } = recordingNav({ tab: "active" });
    navigateWithReturnTo(nav, vehicle, { screenId: "vehicle-list" });
    expect(navigated).toEqual([vehicle]);
    expect(updated).toEqual([{ returnTo: "vehicle-list?tab=active" }]);
  });

  test("no returnTo when the target resolves to the host itself", () => {
    const { nav, updated } = recordingNav();
    navigateWithReturnTo(nav, vehicle, { screenId: "vehicle-detail", entityId: "abc" });
    expect(updated).toEqual([]);
  });

  test("without a host only the params are set", () => {
    const { nav, updated } = recordingNav();
    navigateWithReturnTo(nav, vehicle, undefined, { name: "Vehicle A" });
    expect(updated).toEqual([{ name: "Vehicle A" }]);
  });
});

describe("navigateToReturn", () => {
  const returnTo = formatReturnTo(
    { screenId: "token-list" },
    { tab: "keys", returnTo: "settings" },
  );
  test.each([
    ["the named host gets its state back", "token-list", { tab: "keys", returnTo: "settings" }],
    ["another target gets no foreign state", "other-screen", { returnTo: null }],
  ])("%s", (_name, screenId, state) => {
    const { nav, navigated, updated } = recordingNav({ returnTo });
    navigateToReturn(nav, { screenId });
    expect(navigated).toEqual([{ screenId }]);
    expect(updated).toEqual([state]);
  });
});

let carried: unknown;
function HostForm({ host }: { readonly host: ReturnHost }): ReactNode {
  carried = useCarriedReturnInput(host);
  return null;
}
/** What the host's form finds when it mounts; `undefined` is an empty form. */
function inputBackAt(host: ReturnHost): unknown {
  render(<HostForm host={host} />).unmount();
  return carried;
}
function EditorScreen(): ReactNode {
  useReturnTarget("draft-editor");
  return null;
}

describe("input carried back to the host form", () => {
  const letter: ReturnHost = { screenId: "letter-send", entityId: "lease-1" };
  const editor = { screenId: "draft-editor", entityId: "draft-1" };
  const typed = { envelope: "large" };
  const jumpToEditor = () => navigateWithReturnTo(navAt(), editor, letter, undefined, typed);
  const navInEditor = () => navAt({ returnTo: "letter-send/lease-1" });
  const openEditor = () =>
    render(
      <NavProvider value={navInEditor()}>
        <EditorScreen />
      </NavProvider>,
    );

  /** The leave questions asked so far, each with its "stay here". */
  let questions: (() => void)[] = [];
  const cleanups: (() => void)[] = [];
  const makeDirty = () => {
    const release = registerUnsavedInputSource(() => true);
    cleanups.push(release);
    return release;
  };
  beforeEach(() => {
    questions = [];
    cleanups.push(setLeaveConfirmer(({ cancel }) => questions.push(cancel)));
  });
  afterEach(() => {
    for (const cleanup of cleanups.splice(0)) cleanup();
  });

  test("the jump leaves a dirty form without asking, the input is back on return", () => {
    const release = makeDirty();
    const { nav, navigated } = recordingNav();
    navigateWithReturnTo(nav, editor, letter, undefined, typed);
    expect(questions).toEqual([]);
    expect(navigated).toEqual([editor]);
    expect(inputBackAt(letter)).toBeUndefined();
    // The host form unmounted with the jump; the editor it returns from holds nothing unsaved.
    release();
    navigateToReturn(navAt(), letter);
    expect(inputBackAt(letter)).toEqual(typed);
  });

  test("a jump without carried input still asks on a dirty form", () => {
    makeDirty();
    navigateWithReturnTo(navAt(), editor, letter);
    expect(questions).toHaveLength(1);
  });

  test("another record's form does not receive the input", () => {
    jumpToEditor();
    navigateToReturn(navAt(), letter);
    expect(inputBackAt({ screenId: "letter-send", entityId: "lease-2" })).toBeUndefined();
  });

  test("a later visit does not bring back input an earlier visit left behind", () => {
    jumpToEditor();
    // The user leaves through the main navigation, so the jump back never happens.
    navigateWithReturnTo(navAt(), editor, letter);
    navigateToReturn(navAt(), letter);
    expect(inputBackAt(letter)).toBeUndefined();
  });

  test("the input survives StrictMode's double initializer and is consumed once", () => {
    jumpToEditor();
    navigateToReturn(navAt(), letter);
    render(
      <StrictMode>
        <HostForm host={letter} />
      </StrictMode>,
    ).unmount();
    expect(carried).toEqual(typed);
    expect(inputBackAt(letter)).toBeUndefined();
  });

  test("a chain A -> B -> C hands each host its own input back, one level per jump", () => {
    const [hostA, hostB] = [{ screenId: "chain-a" }, { screenId: "chain-b" }];
    navigateWithReturnTo(navAt(), hostB, hostA, undefined, { fromA: "typed in A" });
    const navInB = navAt({ returnTo: "chain-a" });
    navigateWithReturnTo(navInB, { screenId: "chain-c" }, hostB, undefined, {
      fromB: "typed in B",
    });
    navigateToReturn(navAt({ returnTo: "chain-b?returnTo=chain-a" }), hostB);
    expect(inputBackAt(hostB)).toEqual({ fromB: "typed in B" });
    navigateToReturn(navInB, hostA);
    expect(inputBackAt(hostA)).toEqual({ fromA: "typed in A" });
  });

  test("only leaving the target any other way than back asks: the input would be lost", () => {
    jumpToEditor();
    openEditor();
    let switched = false;
    requestTabSwitch(() => {
      switched = true;
    });
    expect(switched).toBe(true);
    expect(questions).toEqual([]);
    requestLeave(() => {});
    expect(questions).toHaveLength(1);
    navigateToReturn(navInEditor(), letter);
    expect(questions).toHaveLength(1);
  });

  test("a declined leave on the way back keeps the input protected", () => {
    jumpToEditor();
    const release = makeDirty();
    openEditor();
    navigateToReturn(navInEditor(), letter);
    expect(questions).toHaveLength(1);
    questions[0]?.();
    release();
    requestLeave(() => {});
    expect(questions).toHaveLength(2);
  });
});
