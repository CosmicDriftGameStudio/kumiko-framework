// A person whose key was erased has no inbox any more: the message is skipped, not failed.

import { expect, test } from "bun:test";
import type { SseEvent } from "@cosmicdrift/kumiko-framework/api";
import { configuredPiiSubjectKms } from "@cosmicdrift/kumiko-framework/crypto";
import { selectMany } from "@cosmicdrift/kumiko-framework/db";
import { tenantChannel } from "@cosmicdrift/kumiko-framework/engine";
import { subjectKeysForEachTest } from "@cosmicdrift/kumiko-testing/helpers";
import { IN_APP_NOTIFICATION_DELIVERED_EVENT } from "@cosmicdrift/kumiko-types/in-app-notification-types";
import type { Account } from "../../__tests__/account-stage.ts";
import { DEADLINE, deliverySuite } from "../../delivery/__tests__/delivery-stage.ts";
import { inAppMessagesTable } from "../tables.ts";

const { stack, send, member, logOf } = deliverySuite({ jobs: "none" });
subjectKeysForEachTest();

const storedFor = ({ id: userId }: Account) => selectMany(stack.db, inAppMessagesTable, { userId });
const inAppLogOf = ({ id: recipientId, tenantId }: Account) =>
  logOf(tenantId, { recipientId, channel: "inApp" });

test("an erased person is skipped, the other recipient still gets the message", async () => {
  const erased = await member();
  const { tenantId } = erased;
  const living = await member(undefined, { tenantId });
  const subject = { kind: "user", userId: erased.id } as const;
  await configuredPiiSubjectKms()?.eraseKey(subject, { requestId: "forget" });
  const pushedTo: unknown[] = [];
  const onEvent = ({ type, data }: SseEvent) => {
    if (type === IN_APP_NOTIFICATION_DELIVERED_EVENT) pushedTo.push(data["userId"]);
  };
  stack.sseBroker.addClient(tenantChannel(tenantId), onEvent, () => {});

  const data = { title: "Ping", body: "Somebody pinged you" };
  await send(tenantId, DEADLINE, { to: [erased.id, living.id], data });

  expect(await inAppLogOf(erased)).toEqual(["inApp skipped:no_address"]);
  expect(await storedFor(erased)).toEqual([]);
  expect(await inAppLogOf(living)).toEqual(["inApp sent"]);
  expect(await storedFor(living)).toHaveLength(1);
  expect(pushedTo).toEqual([living.id]);
});
