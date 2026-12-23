import { afterEach, beforeEach, expect } from "bun:test";
import {
  setupTestStack,
  type TestStack,
  type TestStackOptions,
} from "@cosmicdrift/kumiko-testing/stack";
import { errorCodeOf } from "@cosmicdrift/kumiko-types/type-guards";
import * as z from "zod";
import type { QueryHandlerDef, SessionUser } from "../../engine/index.ts";
import { isKumikoError } from "../../errors/index.ts";
import { createLogger, setProcessLogger } from "../../logging/index.ts";
import { testTenantId } from "../../seeding/seed-users.ts";
import { CSRF_HEADER_NAME } from "../auth-middleware.ts";
import { AUTH_COOKIE_BASE, CSRF_COOKIE_BASE } from "../session-cookies.ts";

/** The tenant of every `TestUsers` account except `otherTenant`. */
export const TENANT = testTenantId(1);
export const OTHER_TENANT = testTenantId(99);

type Headers = Readonly<Record<string, string>>;

export type ApiCall = {
  /** Signed in as this user, by bearer token. */
  readonly as?: SessionUser;
  /** A bearer token sent as it is, instead of `as`. */
  readonly token?: string;
  readonly headers?: Headers;
  /** What the X-Forwarded-For header names. */
  readonly forwardedFor?: string;
  /** The address the connection comes from. */
  readonly socketIp?: string;
  /** Text and bytes are sent as they are, everything else as JSON. */
  readonly body?: string | Uint8Array<ArrayBuffer> | object;
};

const isRawBody = (body: ApiCall["body"]) =>
  body === undefined || typeof body === "string" || body instanceof Uint8Array;

/** `send(stack, "POST /api/write", { as: user, body })` over the real HTTP app. */
export async function send(stack: TestStack, route: string, call: ApiCall = {}): Promise<Response> {
  const [method, path = ""] = route.split(" ");
  const token = call.as ? await stack.jwt.sign(call.as) : call.token;
  const { body } = call;
  return stack.app.request(
    path,
    {
      method,
      headers: {
        ...(body !== undefined && { "content-type": "application/json" }),
        ...(token !== undefined && { authorization: `Bearer ${token}` }),
        ...(call.forwardedFor !== undefined && { "x-forwarded-for": call.forwardedFor }),
        ...call.headers,
      },
      body: isRawBody(body) ? body : JSON.stringify(body),
    },
    call.socketIp,
  );
}

export type DispatchEntry = "write" | "query" | "command" | "stream" | "batch" | "query-batch";

/** Calls the handler `type` through /api/<entry>, as the only item of the two batch entries. */
export function dispatch(
  stack: TestStack,
  entry: DispatchEntry,
  type: string,
  payload: object = {},
  call: ApiCall = {},
): Promise<Response> {
  const item = { type, payload };
  const listNames: Partial<Record<DispatchEntry, string>> = {
    batch: "commands",
    "query-batch": "queries",
  };
  const listName = listNames[entry];
  const body = listName === undefined ? item : { [listName]: [item] };
  return send(stack, `POST /api/${entry}`, { ...call, body });
}

/** The cookie of a browser session. Without `withCsrf` it lacks the token a write needs. */
export const sessionCookie = async (stack: TestStack, user: SessionUser): Promise<string> =>
  `${AUTH_COOKIE_BASE}=${await stack.jwt.sign(user)}`;

export const withCsrf = (cookie: string, csrf = "test-csrf-token"): Headers => ({
  Cookie: `${cookie}; ${CSRF_COOKIE_BASE}=${csrf}`,
  [CSRF_HEADER_NAME]: csrf,
});

const INTERNALS = [
  /(\\n|\n)\s+at |\.tsx?:\d|\bECONN/i, // stack traces, source paths, connection errors
  /\bselect\b.+\bfrom\b|\binsert into\b|\bpostgres|\bkumiko_(?!tenant\b)/i, // SQL, table names
];

type WireRefusal = { readonly code: string; readonly i18nKey?: string; readonly details?: unknown };
type WireAnswer = { readonly error?: string | WireRefusal };

/**
 * "200", or everything that names the refusal: "403 access_denied errors.access.denied (reason)".
 * One that says when to come back ends in "+Retry-After". Fails when the body shows internals.
 */
export async function refusalOf(response: Response): Promise<string> {
  const text = await response.text();
  for (const internals of INTERNALS) expect(text).not.toMatch(internals);
  const parts: (string | undefined)[] = [String(response.status)];
  if (text.startsWith("{")) {
    const { error }: WireAnswer = JSON.parse(text);
    if (typeof error === "string") parts.push(error);
    else if (error) parts.push(error.code, error.i18nKey, reasonIn(error.details));
  } else if (!response.ok) {
    parts.push(text);
  }
  if (Number(response.headers.get("retry-after")) > 0) parts.push("+Retry-After");
  return parts.filter(Boolean).join(" ");
}

function reasonIn(details: unknown): string | undefined {
  const parsed = z.object({ reason: z.string() }).safeParse(details);
  return parsed.success ? `(${parsed.data.reason})` : undefined;
}

export const RATE_LIMITED = "429 rate_limited errors.rate_limited +Retry-After";
export const ACCESS_DENIED = "403 access_denied errors.access.denied";

/** `refusalOf` of `times` calls, each sent after the answer to the one before. */
export async function inTurn(
  times: number,
  call: (index: number) => Promise<Response>,
): Promise<string[]> {
  const refusals: string[] = [];
  for (let index = 0; index < times; index++) refusals.push(await refusalOf(await call(index)));
  return refusals;
}

/** The JSON body of an answer that must be a 200. */
export async function okBody(response: Response): Promise<unknown> {
  expect(response.status).toBe(200);
  return response.json();
}

let lastClient = 0;

/** An address no other call used: limits count per address, so tests never share a bucket. */
export function newClientIp(): string {
  lastClient += 1;
  return `10.20.${Math.floor(lastClient / 250)}.${(lastClient % 250) + 1}`;
}

/** A query handler without input that answers with what `run` returns. */
export function probeQueryHandler(
  name: string,
  roles: readonly string[],
  run: (user: SessionUser) => unknown = () => ({ ok: true }),
): QueryHandlerDef {
  return {
    name,
    schema: z.object({}),
    access: { roles: [...roles] },
    handler: async (query) => run(query.user),
  };
}

/** What a test route answers: what `run` returns, or the code and message of what it throws. */
export async function answerOf(run: () => Promise<unknown>): Promise<Response> {
  try {
    return Response.json(await run());
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    const status = isKumikoError(e) ? e.httpStatus : 500;
    return Response.json({ error: { code: errorCodeOf(e), message } }, { status });
  }
}

/** Runs `run` on a stack of its own, for a case that needs other options than its file. */
export async function withStack(
  options: TestStackOptions,
  run: (stack: TestStack) => Promise<void>,
): Promise<void> {
  const stack = await setupTestStack(options);
  try {
    await run(stack);
  } finally {
    await stack.cleanup();
  }
}

/** What the process logger wrote during the current test, newest last. */
export function processLogOfEachTest() {
  const lines: Record<string, unknown>[] = [];
  const write = (chunk: string) => void lines.push(JSON.parse(chunk));
  beforeEach(() => {
    lines.length = 0;
    setProcessLogger(createLogger({ destination: { write } }));
  });
  afterEach(() => setProcessLogger(null));
  return {
    linesSaying: (text: string) => lines.filter(({ msg }) => String(msg).includes(text)),
  };
}
