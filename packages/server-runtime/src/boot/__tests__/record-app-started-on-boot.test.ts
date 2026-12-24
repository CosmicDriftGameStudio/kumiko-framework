import { describe, expect, test } from "bun:test";
import { resolveAppStartedPayload } from "../record-app-started-on-boot";

const STARTED_AT = "2026-10-04T10:00:00Z";
const resolve = (source: Record<string, string>) =>
  resolveAppStartedPayload(source, "fallback-host", STARTED_AT);

describe("resolveAppStartedPayload", () => {
  test("takes version, commit and instance id from the environment", () => {
    expect(
      resolve({ KUMIKO_APP_VERSION: "1.2.3", KUMIKO_GIT_COMMIT: "abc1234", HOSTNAME: "pod-a" }),
    ).toEqual({ version: "1.2.3", commit: "abc1234", instanceId: "pod-a", startedAt: STARTED_AT });
  });

  test.each<[string, Record<string, string>]>([
    ["missing", {}],
    ["empty", { KUMIKO_APP_VERSION: "", KUMIKO_GIT_COMMIT: "" }],
  ])("a %s version becomes 'unknown' and omits the commit", (_label, source) => {
    const payload = resolve({ ...source, HOSTNAME: "pod-a" });
    expect(payload.version).toBe("unknown");
    expect("commit" in payload).toBe(false);
  });

  test.each<[string, Record<string, string>, string]>([
    ["KUMIKO_INSTANCE_ID first", { KUMIKO_INSTANCE_ID: "app-0", HOSTNAME: "pod-a" }, "app-0"],
    ["HOSTNAME if that is empty", { KUMIKO_INSTANCE_ID: "", HOSTNAME: "pod-a" }, "pod-a"],
    ["the OS hostname when both are missing", {}, "fallback-host"],
  ])("the instance id is %s", (_case, source, instanceId) => {
    expect(resolve(source).instanceId).toBe(instanceId);
  });
});
