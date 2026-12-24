// A repeated request id: a rolled-back 5xx may be retried, every settled or unknown outcome is
// replayed without running the handler again.
import { beforeAll, beforeEach, expect, test } from "bun:test";
import { sharedWidgetTable } from "@cosmicdrift/kumiko-testing/helpers";
import { asRawClient } from "../../db/query.ts";
import type { HandlerContext, SessionUser } from "../../engine/index.ts";
import { UnprocessableError, writeFailure } from "../../errors/index.ts";
import { TestUsers } from "../../seeding/seed-users.ts";
import { generateId } from "../../utils/index.ts";
import { pipelineStage, saveWidget } from "./pipeline-stage.ts";

const stage = pipelineStage();
let runs = 0;
beforeEach(() => {
  runs = 0;
});
beforeAll(async () => {
  await asRawClient(stage.db).unsafe(`
    CREATE FUNCTION reject_widget_at_commit() RETURNS trigger AS $$
    BEGIN
      IF NEW.name = 'commit-fails' THEN RAISE EXCEPTION 'rejected at commit'; END IF;
      RETURN NULL;
    END;
    $$ LANGUAGE plpgsql`);
  await asRawClient(stage.db).unsafe(`
    CREATE CONSTRAINT TRIGGER widget_commit_gate AFTER INSERT ON "${sharedWidgetTable.tableName}"
    DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION reject_widget_at_commit()`);
});

const saves = (name: string) => async (ctx: HandlerContext, user: SessionUser) => {
  runs += 1;
  await saveWidget(name, user, ctx.db);
};
const failsOnce = async (ctx: HandlerContext, user: SessionUser) => {
  await saves("retried")(ctx, user);
  if (runs === 1) throw new Error("transient boom");
};

type Command = ReturnType<typeof stage.commandOf>;
/** What the outcome consists of; request id and timestamp of the envelope differ per call. */
async function settled(response: Response) {
  const { isSuccess, error } = await response.json();
  return { isSuccess, code: error?.code, message: error?.message, details: error?.details };
}
async function sendTwice({ type, payload }: Command) {
  const requestId = generateId();
  const send = async () =>
    settled(await stage.stack.http.write(type, payload, TestUsers.admin, requestId));
  return [await send(), await send()];
}

test("a write that failed with a rolled-back 5xx succeeds when repeated", async () => {
  const [first, second] = await sendTwice(stage.commandOf(failsOnce));

  expect(first).toMatchObject({ isSuccess: false, code: "internal_error" });
  expect(second).toMatchObject({ isSuccess: true });
  expect(runs).toBe(2);
  expect(await stage.widgetNames()).toEqual(["retried"]);
});

test("a batch likewise, and its rolled-back first command lands once", async () => {
  const save = stage.commandOf((ctx, user) => saveWidget("first", user, ctx.db));
  const commands = [save, stage.commandOf(failsOnce)];
  const requestId = generateId();
  const send = async () => {
    const response = await stage.stack.http.batch(commands, TestUsers.admin, requestId);
    return (await response.json()).isSuccess;
  };

  expect([await send(), await send()]).toEqual([false, true]);
  expect(runs).toBe(2);
  expect(await stage.widgetNames()).toEqual(["first", "retried"]);
});

test("a 4xx rejection is replayed", async () => {
  const [first, second] = await sendTwice(
    stage.commandOf(async () => {
      runs += 1;
      return writeFailure(new UnprocessableError("always_rejected"));
    }),
  );

  expect(first).toMatchObject({ isSuccess: false, details: { reason: "always_rejected" } });
  expect(second).toEqual(first);
  expect(runs).toBe(1);
});

test("a failure raised by COMMIT is replayed: whether it was written is unknown", async () => {
  const [first, second] = await sendTwice(stage.commandOf(saves("commit-fails")));

  expect(first).toMatchObject({ isSuccess: false });
  expect(second).toEqual(first);
  expect(runs).toBe(1);
});
