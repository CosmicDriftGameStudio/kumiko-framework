import { describe, expect, test } from "bun:test";
import { testTenantId } from "@cosmicdrift/kumiko-framework/seeding";
import { killedChannelsFromEnv, killSwitchOf } from "../delivery-kill-switch.ts";

const CHANNELS = ["email", "push", "inApp"];
const tenant = testTenantId(1);

function killSwitchFromEnv(raw: string | undefined, channelNames: readonly string[]) {
  const killed = killedChannelsFromEnv(raw, channelNames);
  return killed === undefined ? undefined : killSwitchOf(killed);
}

describe("killSwitchFromEnv", () => {
  test("not set and empty mean no emergency stop", () => {
    expect(killSwitchFromEnv(undefined, CHANNELS)).toBeUndefined();
    expect(killSwitchFromEnv("", CHANNELS)).toBeUndefined();
    expect(killSwitchFromEnv("   ", CHANNELS)).toBeUndefined();
  });

  test("one channel stops only that channel", async () => {
    const killed = killSwitchFromEnv("email", CHANNELS);
    expect(await killed?.(tenant, "email")).toBe(true);
    expect(await killed?.(tenant, "push")).toBe(false);
  });

  test("several channels with spaces around the names", async () => {
    const killed = killSwitchFromEnv(" email , push ", CHANNELS);
    expect(await killed?.(tenant, "email")).toBe(true);
    expect(await killed?.(tenant, "push")).toBe(true);
    expect(await killed?.(tenant, "inApp")).toBe(false);
  });

  test("a star alone stops every channel for every tenant", async () => {
    const killed = killSwitchFromEnv("*", CHANNELS);
    expect(await killed?.(tenant, "email")).toBe(true);
    expect(await killed?.(testTenantId(2), "inApp")).toBe(true);
  });

  test("an unknown channel name aborts with the known names", () => {
    expect(() => killSwitchFromEnv("email, emial", CHANNELS)).toThrow(
      /KUMIKO_DELIVERY_KILLED_CHANNELS names unknown delivery channel\(s\): emial\. Known channels: email, push, inApp/,
    );
  });

  test("a star next to a name aborts, the stricter reading", () => {
    expect(() => killedChannelsFromEnv("*,email", CHANNELS)).toThrow(
      /mixes "\*" with channel names/,
    );
  });

  test("a value without any name aborts instead of meaning no stop", () => {
    expect(() => killedChannelsFromEnv(",", CHANNELS)).toThrow(/names no channel/);
    expect(() => killedChannelsFromEnv(", ,", CHANNELS)).toThrow(/names no channel/);
  });

  test("a star lists every known channel", () => {
    expect(killedChannelsFromEnv("*", CHANNELS)).toEqual(CHANNELS);
  });
});
