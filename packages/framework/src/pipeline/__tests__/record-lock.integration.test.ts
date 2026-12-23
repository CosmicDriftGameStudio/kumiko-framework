// lockedWhen: a stored row whose state meets the entity condition cannot be changed or deleted
// through the event-store executor, whatever the calling handler returns, while the write that
// sets the lock itself passes. A call site opts out per executor call.
import { expect, test } from "bun:test";
import { type StoredTestEvent, storedEvents } from "@cosmicdrift/kumiko-testing/helpers";
import { WritePurposes } from "../../db/event-store-executor.ts";
import {
  createBooleanField,
  createEntity,
  createEntityExecutor,
  createSystemUser,
  defineFeature,
  type HandlerContext,
  type SessionUser,
} from "../../engine/index.ts";
import { TestUsers } from "../../seeding/seed-users.ts";
import { generateId } from "../../utils/index.ts";
import { pipelineStage, plainText } from "./pipeline-stage.ts";

const { admin } = TestUsers;
const ticketEntity = createEntity({
  name: "ticket",
  table: "read_lock_tickets",
  fields: {
    title: plainText,
    // Two-word name on purpose: the guard reads the stored row, which must be camelCase.
    isAcknowledged: createBooleanField({ default: false }),
  },
  lockedWhen: { field: "isAcknowledged", eq: true },
});
const { executor, table: ticketTable } = createEntityExecutor(ticketEntity);

const access = { access: { roles: ["Admin"] } };
const stage = pipelineStage({
  features: [defineFeature("lock", (r) => r.crud(ticketEntity, { write: access, read: access }))],
});
const { stack } = stage;

const command = (verb: "create" | "update" | "delete") => `lock:write:ticket:${verb}`;
const createTicket = async (isAcknowledged: boolean) =>
  (
    await stack.http.writeOk<{ id: string }>(
      command("create"),
      { title: "t", isAcknowledged },
      admin,
    )
  ).id;
const crud = (verb: "update" | "delete", payload: object, user: SessionUser = admin) =>
  stack.http.write(command(verb), payload, user);
const eventsOf = (id: string): Promise<readonly StoredTestEvent[]> =>
  storedEvents(stage.db, { aggregateId: id });

type Call = (id: string) => Promise<Response>;
const changes = { title: "changed" };
const byExecutor =
  (
    options?: Parameters<typeof executor.update>[3],
    as: (user: SessionUser) => SessionUser = (u) => u,
  ): Call =>
  (id) =>
    stage.attempt(({ db }, user) =>
      executor.update({ id, version: 1, changes }, as(user), db, options),
    );
const asSystem = ({ tenantId }: SessionUser) => createSystemUser(tenantId);
/** Answers with something else than the lifecycle result: the guard must not depend on it. */
const quietly = (
  write: (ctx: HandlerContext, user: SessionUser) => Promise<{ isSuccess: boolean }>,
) =>
  stage.attempt(async (ctx, user) => {
    const result = await write(ctx, user);
    return result.isSuccess ? { ok: true } : result;
  });

test.each<[string, Call]>([
  ["the generic update", (id) => crud("update", { id, version: 1, changes })],
  ["the generic delete", (id) => crud("delete", { id, version: 1 })],
  [
    "an unsafeSkipLockGuard in the request payload",
    (id) => crud("update", { id, version: 1, changes, unsafeSkipLockGuard: true }),
  ],
  ["a custom handler", byExecutor()],
  [
    "a nested ctx.dispatch.write",
    (id) =>
      stage.attempt(({ dispatch }) => {
        const { type, payload } = stage.commandOf(({ db }, user) =>
          executor.update({ id, version: 1, changes }, user, db),
        );
        return dispatch.write(type, payload);
      }),
  ],
  [
    "a custom update with an answer of its own",
    (id) => quietly(({ db }, user) => executor.update({ id, version: 1, changes }, user, db)),
  ],
  [
    "a custom delete with an answer of its own",
    (id) => quietly(({ db }, user) => executor.delete({ id }, user, db)),
  ],
  [
    "a system-user write without a writePurpose",
    byExecutor({ skipOptimisticLock: true }, asSystem),
  ],
  [
    "a regular user's write with a writePurpose",
    byExecutor({ skipOptimisticLock: true, writePurpose: WritePurposes.erasure }),
  ],
])("a locked record rejects %s and writes no event", async (_way, call) => {
  const id = await createTicket(true);
  const response = await call(id);
  expect(response.status).toBe(409);
  expect((await response.json()).error).toMatchObject({
    code: "record_locked",
    i18nKey: "errors.recordLocked",
  });
  expect(await eventsOf(id)).toHaveLength(1);
  expect(await stage.rows(ticketTable)).toMatchObject([{ title: "t", version: 1 }]);
});

test("an unsafeSkipLockGuard among the changes is refused as well", async () => {
  const id = await createTicket(true);
  const hidden = { ...changes, unsafeSkipLockGuard: true };
  const response = await crud("update", { id, version: 1, changes: hidden });
  expect(response.status).toBeGreaterThanOrEqual(400);
  expect(await eventsOf(id)).toHaveLength(1);
});

test("the write that sets the lock passes, the next write is rejected", async () => {
  const id = await createTicket(false);
  const locking = { id, version: 1, changes: { isAcknowledged: true } };
  expect((await crud("update", locking)).status).toBe(200);
  const late = await crud("update", { id, version: 2, changes });
  expect((await late.json()).error.code).toBe("record_locked");
  expect(await eventsOf(id)).toHaveLength(2);
});

test("an open record stays editable and deletable", async () => {
  const id = await createTicket(false);
  await stack.http.writeOk(command("update"), { id, version: 1, changes }, admin);
  await stack.http.writeOk(command("delete"), { id, version: 2 }, admin);
});

test("permission is checked before the lock, so a locked record leaks nothing", async () => {
  const locked = await createTicket(true);
  const refusalFor = async (id: string, user: SessionUser) => {
    const response = await crud("update", { id, version: 1, changes }, user);
    return { status: response.status, code: (await response.json()).error.code };
  };

  expect((await refusalFor(locked, TestUsers.user)).status).toBe(403);
  const foreign = await refusalFor(locked, TestUsers.otherTenant);
  expect(foreign.code).not.toBe("record_locked");
  expect(foreign).toEqual(await refusalFor(generateId(), TestUsers.otherTenant));
  expect(await eventsOf(locked)).toHaveLength(1);
});

test("forget (Art. 17) erases a locked record without any option", async () => {
  const id = await createTicket(true);
  const forgotten = await quietly(({ db }, user) => executor.forget({ id }, user, db));
  expect(forgotten.status).toBe(200);
  expect(await stage.rows(ticketTable)).toEqual([]);
});

test("a system-user write with writePurpose erasure reaches a locked record", async () => {
  const id = await createTicket(true);
  const options = { skipOptimisticLock: true, writePurpose: WritePurposes.erasure };
  expect((await byExecutor(options, asSystem)(id)).status).toBe(200);
  expect(await stage.rows(ticketTable)).toMatchObject([{ title: "changed" }]);
});

test("an executor call with unsafeSkipLockGuard may unlock", async () => {
  const id = await createTicket(true);
  const reopen = { id, version: 1, changes: { isAcknowledged: false } };
  await stage.inHandler(({ db }, user) =>
    executor.update(reopen, user, db, { unsafeSkipLockGuard: true }),
  );
  await stack.http.writeOk(command("update"), { id, version: 2, changes }, admin);
});
