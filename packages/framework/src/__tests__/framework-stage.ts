import { afterEach } from "bun:test";
import { outcomeOf } from "@cosmicdrift/kumiko-testing/helpers";
import type { TestStack } from "@cosmicdrift/kumiko-testing/stack";
import type { SessionUser } from "../engine/types/index.ts";
import { TestUsers } from "../seeding/seed-users.ts";

type Values = Record<string, unknown>;
type WriteVerb = "create" | "update" | "delete" | "restore";
/** What an update needs to name the row: spread it next to `changes`. */
export type RowVersion = { readonly id: string; readonly version: number };

/** The handlers `entity` has in `feature` over HTTP, as TestUsers.admin by default. */
export function entityOverHttp(stack: TestStack, feature: string, entity: string) {
  const { admin } = TestUsers;
  const writeType = (verb: WriteVerb) => `${feature}:write:${entity}:${verb}`;
  const listType = `${feature}:query:${entity}:list`;
  const writeOk = (verb: WriteVerb, payload: Values, user: SessionUser) =>
    stack.http.writeOk<{ id: string; data: Values & { version: number } }>(
      writeType(verb),
      payload,
      user,
    );
  const attempt = (verb: WriteVerb, payload: Values, user: SessionUser): Promise<Response> =>
    stack.http.write(writeType(verb), payload, user);
  return {
    async create(values: Values, user: SessionUser = admin): Promise<RowVersion> {
      const { id, data } = await writeOk("create", values, user);
      return { id, version: data.version };
    },
    /** Answers with the values of the row after the update. */
    update: async (row: RowVersion, changes: Values, user: SessionUser = admin) =>
      (await writeOk("update", { id: row.id, version: row.version, changes }, user)).data,
    /** Answers with the id the server confirms. */
    delete: async (id: string, user: SessionUser = admin) =>
      (await writeOk("delete", { id }, user)).id,
    restore: async (id: string, user: SessionUser = admin) =>
      (await writeOk("restore", { id }, user)).id,
    /** A write that may be refused, for checks on the raw answer. */
    attempt,
    /** "200", or the refusal of a write: "422 ownership_denied". */
    outcome: async (verb: WriteVerb, payload: Values, user: SessionUser): Promise<string> =>
      outcomeOf(await attempt(verb, payload, user)),
    /** The page a list answers with. */
    list: (user: SessionUser = admin, payload: Values = {}) =>
      stack.http.queryOk<{ rows: readonly Values[]; total?: number; retentionDays?: number }>(
        listType,
        payload,
        user,
      ),
    listOutcome: async (payload: Values): Promise<string> =>
      outcomeOf(await stack.http.query(listType, payload, admin)),
    detail: (id: string, user: SessionUser = admin) =>
      stack.http.queryOk<Values | null>(`${feature}:query:${entity}:detail`, { id }, user),
  };
}

export type LiveFrame = { readonly event: string; readonly data: Values };

function framesIn(received: string): readonly LiveFrame[] {
  // What follows the last blank line is a frame still in flight.
  const complete = received.split("\n\n").slice(0, -1);
  return complete.flatMap((block) => {
    const event = block.match(/^event: (.*)$/m)?.[1];
    if (event === undefined || event === "ping") return [];
    return [{ event, data: JSON.parse(block.match(/^data: (.*)$/m)?.[1] ?? "{}") }];
  });
}

/** Opens /api/sse streams, anonymous without a user; they are closed after each test. */
export function liveStreams(stack: TestStack) {
  const opened: { close: () => Promise<void> }[] = [];
  afterEach(async () => {
    await Promise.all(opened.splice(0).map((stream) => stream.close()));
  });
  return async function open(user?: SessionUser, query = "") {
    const headers = new Headers();
    if (user) headers.set("Authorization", `Bearer ${await stack.jwt.sign(user)}`);
    const response = await stack.app.request(`/api/sse${query}`, { headers });
    const reader = response.body?.getReader();
    if (response.status !== 200 || !reader) throw new Error(`/api/sse: ${response.status}`);
    const decoder = new TextDecoder();
    let received = "";
    const readMore = async (): Promise<void> => {
      const { value, done } = await reader.read();
      if (done) throw new Error("the stream ended before the awaited frame arrived");
      received += decoder.decode(value, { stream: true });
    };
    const stream = {
      /** Everything received so far, as sent. */
      raw: () => received,
      frames: () => framesIn(received),
      dataOf: (event: string) =>
        framesIn(received).flatMap((frame) => (frame.event === event ? [frame.data] : [])),
      /** Reads until `count` frames named `event` are in and answers with their data. */
      async until(event: string, count = 1): Promise<readonly Values[]> {
        while (stream.dataOf(event).length < count) await readMore();
        return stream.dataOf(event);
      },
      close: () => reader.cancel(),
    };
    opened.push(stream);
    // The first ping follows the subscription: writes from here on reach the stream.
    while (!received.includes("event: ping")) await readMore();
    return stream;
  };
}

/** Delivers all stored events; one pass reads at most one batch. */
export async function deliverEvents({ eventDispatcher }: TestStack): Promise<void> {
  if (!eventDispatcher) throw new Error("the stack has no event consumers");
  while ((await eventDispatcher.runOnce()).processed > 0);
}
