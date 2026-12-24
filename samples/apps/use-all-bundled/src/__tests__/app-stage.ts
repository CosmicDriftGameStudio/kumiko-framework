import { afterAll, beforeAll } from "bun:test";
import { type KumikoServerHandle, runDevApp } from "@cosmicdrift/kumiko-dev-server";
import { asRawClient } from "@cosmicdrift/kumiko-framework/db";
import type { TenantId } from "@cosmicdrift/kumiko-framework/engine";
import { composeFeatures } from "@cosmicdrift/kumiko-server-runtime/compose-features";
import {
  CSRF_COOKIE_NAME,
  CSRF_HEADER_NAME,
  PLAYWRIGHT_DEMO_ENV,
} from "@cosmicdrift/kumiko-testing/e2e/constants";
import { withEnvForSuite } from "@cosmicdrift/kumiko-testing/helpers";
import type { TestStack } from "@cosmicdrift/kumiko-testing/stack";
import { devAppOptions } from "../app/dev-app-options";
import { APP_FEATURES, AUTH_COMPOSE_OPTIONS } from "../run-config";

type Row = Record<string, unknown>;
type DevAppStage = { withDemoData?: boolean; env?: Record<string, string> };

export const composedAppFeatures = () =>
  composeFeatures([...APP_FEATURES], { includeBundled: true, authOptions: AUTH_COMPOSE_OPTIONS });

/** Starts the dev app of this sample; the environment it needs stays set for the whole suite. */
function devAppStarter({ withDemoData = false, env }: DevAppStage) {
  const { JWT_SECRET, KUMIKO_SECRETS_MASTER_KEY_V1 } = PLAYWRIGHT_DEMO_ENV;
  withEnvForSuite({
    JWT_SECRET,
    KUMIKO_SECRETS_MASTER_KEY_V1,
    KUMIKO_SECRETS_MASTER_KEY_CURRENT_VERSION: "1",
    ...env,
  });
  return () => {
    const { clientEntry: _entry, htmlPath: _html, watchDirs: _dirs, seeds, ...app } = devAppOptions;
    return runDevApp({
      ...app,
      seeds: withDemoData ? seeds : undefined,
      port: 0,
      installSignalHandlers: false,
      stylesheet: false,
    });
  };
}

/** The dev app with real sessions for the whole file. */
export function devAppForSuite(options: DevAppStage = {}): () => TestStack {
  const start = devAppStarter(options);
  let running: KumikoServerHandle | undefined;
  beforeAll(async () => {
    running = await start();
  });
  afterAll(() => running?.stop());
  return () => {
    if (!running) throw new Error("the dev app is read before it has started");
    return running.stack;
  };
}

export function devAppStartedAndStopped(): void {
  const start = devAppStarter({});
  beforeAll(async () => (await start()).stop());
}

export async function sqlRows<T = Row>(
  stack: TestStack,
  sql: string,
  params: readonly unknown[] = [],
): Promise<T[]> {
  return Array.from(await asRawClient(stack.db).unsafe<T>(sql, params));
}

/** Every row a tenant has in `tables`, by table, to compare before and after. */
export async function rowsOfTenant<Table extends string>(
  stack: TestStack,
  tables: readonly Table[],
  tenantId: TenantId,
): Promise<Record<Table, Row[]>> {
  const read = async (table: Table) => {
    const sql = `SELECT to_jsonb(t) AS row FROM "${table}" t
      WHERE "tenant_id"::text = $1 ORDER BY "id"::text`;
    return [table, (await sqlRows<{ row: Row }>(stack, sql, [tenantId])).map(({ row }) => row)];
  };
  return Object.fromEntries(await Promise.all(tables.map(read)));
}

/** Request headers of a browser that has signed in with email and password. */
export async function signedInHeaders(
  stack: TestStack,
  account: { email: string; password: string },
) {
  const { email, password } = account;
  const login = await stack.http.raw("POST", "/api/auth/login", { email, password });
  if (!login.ok) throw new Error(`sign-in answered ${login.status}: ${await login.text()}`);
  const cookies = login.headers.getSetCookie().map((cookie) => cookie.split(";")[0] ?? "");
  const csrf = cookies.find((cookie) => cookie.startsWith(`${CSRF_COOKIE_NAME}=`));
  return {
    Cookie: cookies.join("; "),
    [CSRF_HEADER_NAME]: csrf?.slice(CSRF_COOKIE_NAME.length + 1) ?? "",
  };
}
