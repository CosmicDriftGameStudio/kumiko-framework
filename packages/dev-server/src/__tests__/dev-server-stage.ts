// Shared stage of the dev-server integration tests: real servers on ports of their own and app
// folders of their own, all taken down after each test, also after a failed one.

import { afterEach } from "bun:test";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { requestContext } from "@cosmicdrift/kumiko-framework/api";
import {
  createBooleanField,
  createEntity,
  createTextField,
  defineFeature,
} from "@cosmicdrift/kumiko-framework/engine";
import { testTenantId } from "@cosmicdrift/kumiko-framework/seeding";
import { freeLoopbackPort } from "@cosmicdrift/kumiko-testing/helpers";
import * as z from "zod";
import {
  type CreateKumikoServerOptions,
  createKumikoServer,
  type KumikoServerHandle,
} from "../create-kumiko-server.ts";
import { type RunDevAppOptions, runDevApp } from "../run-dev-app.ts";

export const TENANT_ID = testTenantId(1);

const probeEntity = createEntity({
  name: "probe",
  fields: {
    title: createTextField({ personal: false, reason: "test_fixture", required: true }),
    done: createBooleanField(),
  },
  table: "kumiko_server_probe",
});

const anonymousQuery = {
  schema: z.object({}),
  access: { roles: ["anonymous"] },
  rateLimit: { disabled: true, reason: "test probe, reachable only inside the test" },
} as const;

export const probeFeature = defineFeature("dev-server-probe", (r) => {
  r.entity(probeEntity);
  r.queryHandler({ name: "ping", ...anonymousQuery, handler: async () => ({ pong: true }) });
  r.queryHandler({
    name: "whoami",
    ...anonymousQuery,
    handler: async () => ({ ip: requestContext.get()?.ip }),
  });
  // Echoes the acting user: a system write reaches it only through Zod and the access check.
  r.writeHandler({
    name: "probe-write",
    schema: z.object({ note: z.string() }),
    access: { roles: ["SystemAdmin"] },
    handler: async (event) => ({
      isSuccess: true as const,
      data: { tenantSeen: event.user.tenantId, roles: event.user.roles },
    }),
  });
});

type DevAppBoot = Partial<Omit<RunDevAppOptions, "envSource">> & {
  readonly env?: Readonly<Record<string, string | undefined>>;
};

type Stoppable = { readonly stop: () => Promise<void> };

/**
 * Call it once per file or describe block. `cleanUpHook: afterAll` keeps servers and folders for
 * the whole block. Servers stop before their folders go: a watcher that sees its entry file
 * vanish ends the process (exit code 75).
 */
export function devServers(cleanUpHook: (cleanUp: () => Promise<void>) => void = afterEach) {
  const running: Stoppable[] = [];
  const folders: string[] = [];
  let cwdBefore: string | undefined;

  cleanUpHook(async () => {
    const stops = await Promise.allSettled(running.splice(0).map((server) => server.stop()));
    if (cwdBefore !== undefined) process.chdir(cwdBefore);
    cwdBefore = undefined;
    for (const dir of folders.splice(0)) rmSync(dir, { recursive: true, force: true });
    for (const stop of stops) if (stop.status === "rejected") throw stop.reason;
  });

  function stopLater<S extends Stoppable>(server: S): S {
    running.push(server);
    return server;
  }

  return {
    stopLater,
    /** A test stack that is cleaned up like the servers. */
    stackOf: async <S extends { readonly cleanup: () => Promise<void> }>(
      opening: Promise<S>,
    ): Promise<S> => {
      const stack = await opening;
      stopLater({ stop: () => stack.cleanup() });
      return stack;
    },
    boot: async (options: Partial<CreateKumikoServerOptions> = {}): Promise<KumikoServerHandle> =>
      stopLater(
        await createKumikoServer({
          features: [probeFeature],
          port: await freeLoopbackPort(),
          installSignalHandlers: false,
          ...options,
        }),
      ),
    /** runDevApp; `env` goes on top of the process environment, undefined removes a value. */
    runDev: async ({ env, ...options }: DevAppBoot = {}): Promise<KumikoServerHandle> =>
      stopLater(
        await runDevApp({
          features: [probeFeature],
          port: await freeLoopbackPort(),
          installSignalHandlers: false,
          envSource: { ...process.env, JWT_SECRET: "test-rundev-secret-32-chars-min!!!!", ...env },
          ...options,
        }),
      ),
    /** Stops now and keeps the server out of the clean-up. */
    stopNow: async (server: Stoppable): Promise<void> => {
      running.splice(0, running.length, ...running.filter((other) => other !== server));
      await server.stop();
    },
    /** A new folder with these files; `cwd: true` also makes it the working directory. */
    folder(files: Readonly<Record<string, string>> = {}, { cwd = false } = {}): string {
      const dir = realpathSync(mkdtempSync(join(tmpdir(), "kumiko-dev-server-")));
      folders.push(dir);
      for (const [name, content] of Object.entries(files)) {
        mkdirSync(dirname(join(dir, name)), { recursive: true });
        writeFileSync(join(dir, name), content);
      }
      if (cwd) {
        cwdBefore ??= process.cwd();
        process.chdir(dir);
      }
      return dir;
    },
  };
}

export const get = (
  server: Pick<KumikoServerHandle, "fetch">,
  url: string,
  init?: RequestInit,
): Promise<Response> => server.fetch(new Request(new URL(url, "http://localhost"), init));

/** Status, content type and body of an answer, to compare in one go. */
export async function seen(response: Response | Promise<Response>) {
  const answer = await response;
  return {
    status: answer.status,
    type: answer.headers.get("content-type"),
    body: await answer.text(),
  };
}

/** What `run` prints through this console method. */
export async function consoleOutput(
  method: "log" | "warn" | "error",
  run: () => Promise<unknown>,
): Promise<string> {
  const lines: string[] = [];
  const original = console[method];
  console[method] = (...parts: unknown[]) => void lines.push(parts.map(String).join(" "));
  try {
    await run();
  } finally {
    console[method] = original;
  }
  return lines.join("\n");
}
