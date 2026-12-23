import { describe, expect, test } from "bun:test";
import {
  type AuditProcess,
  BunAuditUnavailableError,
  runBunAuditOnce,
} from "../_lib/security-audit";

const streamOf = (text: string, until: Promise<void>) =>
  new ReadableStream<Uint8Array>({
    async start(controller) {
      if (text !== "") controller.enqueue(new TextEncoder().encode(text));
      await until;
      controller.close();
    },
  });

// Emits `output` on stdout and only ends once kill() is called, like a hung
// `bun audit` that the timeout has to terminate.
function hangingProcess(output: string): AuditProcess {
  let release: () => void = () => {};
  const killed = new Promise<void>((resolve) => {
    release = resolve;
  });
  return {
    stdout: streamOf(output, killed),
    stderr: streamOf("", killed),
    exited: killed.then(() => 143),
    kill: release,
  };
}

function finishedProcess(output: string): AuditProcess {
  const done = Promise.resolve();
  return {
    stdout: streamOf(output, done),
    stderr: streamOf("", done),
    exited: Promise.resolve(0),
    kill: () => {},
  };
}

const TRUNCATED = '{"advisories": [{"id"';
const failureOf = (timeoutMs: number, spawned: () => AuditProcess) =>
  runBunAuditOnce("/root", timeoutMs, spawned).catch((e: unknown) => e);

describe("runBunAuditOnce", () => {
  test.each<[string, string]>([
    ["empty streams after a self-kill report the timeout", ""],
    ["truncated JSON after a self-kill is unavailable, not a parse error", TRUNCATED],
  ])("%s", async (_name, output) => {
    const error = await failureOf(20, () => hangingProcess(output));
    expect(error).toBeInstanceOf(BunAuditUnavailableError);
    expect((error as Error).message).toContain("exceeding its 20ms timeout");
  });

  test("broken JSON without a timeout stays a generic error", async () => {
    const error = await failureOf(5_000, () => finishedProcess(TRUNCATED));
    expect(error).toBeInstanceOf(Error);
    expect(error).not.toBeInstanceOf(BunAuditUnavailableError);
    expect((error as Error).message).toContain("non-JSON");
  });
});
