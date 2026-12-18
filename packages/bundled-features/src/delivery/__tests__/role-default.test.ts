import { describe, expect, test } from "bun:test";
import type { DeliveryMode } from "@cosmicdrift/kumiko-types/notification-settings";
import type { NotificationPolicyRow } from "../db/queries/policies.ts";
import { resolveDefaultForRoles } from "../role-default.ts";

function row(mode: DeliveryMode, locked: boolean, role?: string): NotificationPolicyRow {
  return { category: "updates", channel: "email", mode, locked, setByUserId: null, role };
}
const resolve = (rows: NotificationPolicyRow[], roles: string[]) =>
  resolveDefaultForRoles(rows, "updates", "email", roles);

describe("resolveDefaultForRoles", () => {
  test("only the default for all", () => {
    expect(resolve([row("collected", false)], ["Intern"])?.mode).toBe("collected");
  });

  test("a role default replaces the default for all", () => {
    const rows = [row("immediate", false), row("collected", false, "Intern")];
    expect(resolve(rows, ["Intern"])?.mode).toBe("collected");
    expect(resolve(rows, ["Manager"])?.mode).toBe("immediate");
    expect(resolve(rows, [])?.mode).toBe("immediate");
  });

  test("only a role default: people without that role get nothing", () => {
    const rows = [row("collected", false, "Intern")];
    expect(resolve(rows, ["Manager"])).toBeUndefined();
    expect(resolve(rows, ["Intern"])?.mode).toBe("collected");
  });

  test("two roles: the stronger mode wins and one locked role locks", () => {
    const rows = [row("collected", false, "Intern"), row("immediate", true, "Manager")];
    const result = resolve(rows, ["Intern", "Manager"]);
    expect(result?.mode).toBe("immediate");
    expect(result?.locked).toBe(true);
  });

  test("a locked default for all stays a floor under a weaker role", () => {
    const rows = [row("immediate", true), row("never", false, "Intern")];
    const result = resolve(rows, ["Intern"]);
    expect(result?.mode).toBe("immediate");
    expect(result?.locked).toBe(true);
  });

  test("a locked role default is locked", () => {
    const rows = [row("immediate", false), row("collected", true, "Intern")];
    const result = resolve(rows, ["Intern"]);
    expect(result?.mode).toBe("collected");
    expect(result?.locked).toBe(true);
  });
});
