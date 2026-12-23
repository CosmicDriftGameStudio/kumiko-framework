import { beforeEach, describe, expect, test } from "bun:test";
import { chmodSync, existsSync, mkdirSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { useTempDirs } from "../../__tests__/source-fixtures";
import { acquireGuardRunSlot, type GuardRunSlotOptions } from "../run-slots";

const tempDir = useTempDirs();
let slotsDir: string;

beforeEach(() => {
  slotsDir = tempDir("guard-slots-test-");
});

function options(overrides: GuardRunSlotOptions): GuardRunSlotOptions {
  return {
    slotsDir,
    environment: { KUMIKO_GUARD_SLOTS: "1" },
    installProcessHooks: false,
    log: () => {},
    ...overrides,
  };
}

const alive = (pid: number, overrides: GuardRunSlotOptions = {}) =>
  options({ pid, isPidAlive: () => true, ...overrides });
const mustNotWait = (message: string) => (): never => {
  throw new Error(message);
};
const slotExists = () => existsSync(join(slotsDir, "slot-0"));

describe("acquireGuardRunSlot", () => {
  test("with one slot the second acquire waits until the first releases", () => {
    const releaseFirst = acquireGuardRunSlot(alive(111));
    const logged: string[] = [];
    let sleeps = 0;
    const releaseSecond = acquireGuardRunSlot(
      alive(222, {
        log: (line) => logged.push(line),
        sleep: () => {
          sleeps++;
          if (sleeps === 3) releaseFirst();
        },
      }),
    );
    expect(sleeps).toBe(3);
    expect(logged).toEqual(["→ waiting for a free guard slot (1 in use)"]);
    expect(slotExists()).toBe(true);
    releaseSecond();
    expect(readdirSync(slotsDir)).toEqual([]);
  });

  test("a slot whose owner pid is dead is taken over", () => {
    mkdirSync(join(slotsDir, "slot-0"));
    writeFileSync(join(slotsDir, "slot-0", "pid"), "999");
    const release = acquireGuardRunSlot(
      options({
        pid: 222,
        isPidAlive: (pid) => pid !== 999,
        sleep: mustNotWait("must not wait for an orphaned slot"),
      }),
    );
    expect(readdirSync(slotsDir)).toEqual(["slot-0"]);
    release();
    expect(readdirSync(slotsDir)).toEqual([]);
  });

  test("a pid-less slot is orphaned only after the grace period", () => {
    mkdirSync(join(slotsDir, "slot-0"));
    let clock = Date.now();
    let sleeps = 0;
    const release = acquireGuardRunSlot(
      options({
        pid: 222,
        now: () => clock,
        sleep: () => {
          sleeps++;
          clock += 61_000;
        },
      }),
    );
    expect(sleeps).toBe(1);
    release();
  });

  test("CI disables the limit", () => {
    const environment = { CI: "true", KUMIKO_GUARD_SLOTS: "1" };
    const first = acquireGuardRunSlot(options({ environment, pid: 111 }));
    const sleep = mustNotWait("must not wait in CI");
    const second = acquireGuardRunSlot(options({ environment, pid: 222, sleep }));
    expect(readdirSync(slotsDir)).toEqual([]);
    first();
    second();
  });

  test("KUMIKO_GUARD_SLOTS=0 disables the limit", () => {
    acquireGuardRunSlot(options({ environment: { KUMIKO_GUARD_SLOTS: "0" } }))();
    expect(readdirSync(slotsDir)).toEqual([]);
  });

  test("release leaves a slot alone that was taken over by another pid", () => {
    const release = acquireGuardRunSlot(alive(111));
    writeFileSync(join(slotsDir, "slot-0", "pid"), "222");
    release();
    expect(slotExists()).toBe(true);
  });

  test("a slot older than the max age is orphaned even if its pid is alive", () => {
    const release111 = acquireGuardRunSlot(alive(111));
    const release = acquireGuardRunSlot(
      alive(222, {
        now: () => Date.now() + 3 * 60 * 60_000,
        sleep: mustNotWait("must not wait for a stale slot"),
      }),
    );
    release111();
    expect(slotExists()).toBe(true);
    release();
    expect(readdirSync(slotsDir)).toEqual([]);
  });

  test("a live owner running longer than 15 minutes keeps its slot", () => {
    const release111 = acquireGuardRunSlot(alive(111));
    const later = { now: () => Date.now() + 20 * 60_000, sleep: mustNotWait("waited") };
    expect(() => acquireGuardRunSlot(alive(222, later))).toThrow("waited");
    expect(readdirSync(slotsDir)).toEqual(["slot-0"]);
    release111();
  });

  test.skipIf(process.getuid === undefined)(
    "a group/world-accessible slots dir of the current user is tightened and still claims a slot",
    () => {
      chmodSync(slotsDir, 0o755);
      const logged: string[] = [];
      const release = acquireGuardRunSlot(options({ log: (line) => logged.push(line) }));
      expect(logged).toEqual([]);
      expect(statSync(slotsDir).mode & 0o777).toBe(0o700);
      expect(readdirSync(slotsDir)).toHaveLength(1);
      release();
    },
  );

  test("filesystem errors fail open without a slot", () => {
    const blocker = join(slotsDir, "blocker");
    writeFileSync(blocker, "");
    const logged: string[] = [];
    const release = acquireGuardRunSlot(
      options({ slotsDir: join(blocker, "slots"), log: (line) => logged.push(line) }),
    );
    expect(logged).toHaveLength(1);
    expect(logged[0]).toMatch(/^→ guard slots unavailable \(\w+\), running without limit$/);
    release();
  });
});
