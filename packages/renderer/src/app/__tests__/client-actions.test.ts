import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";
import type { RowActionClientAction } from "@cosmicdrift/kumiko-framework/ui-types";
import {
  type ActionNotice,
  type ClientActionHandler,
  runClientAction,
} from "../client-actions.tsx";

const ping: RowActionClientAction = {
  kind: "clientAction",
  id: "ping",
  label: "x:ping",
  action: "x:ping",
};
const translate = (key: string): string => `t(${key})`;
const succeeds = async () => ({ ok: true }) as const;
const fails = async () => ({ ok: false, message: "x:nope" }) as const;

let consoleError: ReturnType<typeof spyOn>;
beforeEach(() => {
  consoleError = spyOn(console, "error").mockImplementation(() => undefined);
});
afterEach(() => {
  consoleError.mockRestore();
});

describe("runClientAction", () => {
  const defaultNotice: ActionNotice = { tone: "success", text: "t(kumiko.clientAction.success)" };
  test.each<[string, Partial<RowActionClientAction>, ClientActionHandler, boolean, ActionNotice[]]>(
    [
      ["success shows the default text", {}, succeeds, true, [defaultNotice]],
      [
        "a declared successMessage replaces it",
        { successMessage: "x:sent" },
        succeeds,
        true,
        [{ tone: "success", text: "t(x:sent)" }],
      ],
      ["successMessage: false stays silent", { successMessage: false }, succeeds, true, []],
      [
        "a failure shows its translated message",
        {},
        fails,
        false,
        [{ tone: "error", text: "t(x:nope)" }],
      ],
      [
        "an unregistered name does not fall back to a prototype property",
        { action: "toString" },
        succeeds,
        false,
        [{ tone: "error", text: "t(kumiko.clientAction.unregistered)" }],
      ],
    ],
  )("%s", async (_name, overrides, handler, succeeded, notices) => {
    const shown: ActionNotice[] = [];
    const runtime = {
      handlers: { "x:ping": handler },
      notify: (notice: ActionNotice) => shown.push(notice),
    };
    const action = { ...ping, ...overrides };
    expect(await runClientAction({ action, payload: {}, runtime, translate })).toBe(succeeded);
    expect(shown).toEqual(notices);
  });

  test("hands the payload to the handler", async () => {
    const payloads: unknown[] = [];
    const handler = async (payload: unknown) => {
      payloads.push(payload);
      return succeeds();
    };
    const runtime = { handlers: { "x:ping": handler }, notify: () => {} };
    await runClientAction({ action: ping, payload: { id: "u1" }, runtime, translate });
    expect(payloads).toEqual([{ id: "u1" }]);
  });

  test("without a notifier a failure is thrown to the host's error surface", async () => {
    const runtime = { handlers: { "x:ping": fails }, notify: undefined };
    const run = runClientAction({ action: ping, payload: {}, runtime, translate });
    await expect(run).rejects.toThrow("t(x:nope)");
  });
});
