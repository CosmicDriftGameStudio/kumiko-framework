import { describe, expect, test } from "bun:test";
import type { DeliveryMode } from "@cosmicdrift/kumiko-types/notification-settings";
import type { NotificationPolicyRow } from "../db/queries/policies.ts";
import { resolveDefaultForRoles } from "../role-default.ts";

function row(
  mode: DeliveryMode,
  locked: boolean,
  role?: string,
  setByUserId: string | null = null,
): NotificationPolicyRow {
  return { category: "updates", channel: "email", mode, locked, setByUserId, role };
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

  test("the lock for all names its setter, not the role row that only set the mode", () => {
    const rows = [row("immediate", true, undefined, "anna"), row("never", false, "Intern", "ben")];
    const result = resolve(rows, ["Intern"]);
    expect(result?.mode).toBe("immediate");
    expect(result?.locked).toBe(true);
    expect(result?.setByUserId).toBe("anna");
  });

  test("with several roles the one that locks names the setter", () => {
    const rows = [
      row("collected", false, "Intern", "ben"),
      row("immediate", true, "Manager", "carla"),
    ];
    expect(resolve(rows, ["Intern", "Manager"])?.setByUserId).toBe("carla");
  });

  test("without a lock the row that decides the mode names the setter", () => {
    const rows = [
      row("collected", false, "Intern", "ben"),
      row("immediate", false, "Manager", "carla"),
    ];
    expect(resolve(rows, ["Intern", "Manager"])?.setByUserId).toBe("carla");
  });
});
