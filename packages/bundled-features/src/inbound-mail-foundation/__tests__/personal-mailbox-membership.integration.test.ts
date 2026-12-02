// A personal mailbox belongs to a person: once its owner is no longer a member of the tenant the
// supervisor stops reading it. Shared mailboxes and mailboxes of current members keep syncing.

import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { selectMany } from "@cosmicdrift/kumiko-framework/db";
import { resetPiiSubjectKmsForTests, updateRows } from "@cosmicdrift/kumiko-testing/helpers";
import { unsafePushTables } from "@cosmicdrift/kumiko-testing/stack";
import { resetInboundInMemory, seedInboundMessage } from "../../inbound-provider-inmemory/index.ts";
import { tenantMembershipsTable } from "../../tenant/membership-table.ts";
import { seedTenantMembership } from "../../tenant/seeding.ts";
import { inboundMessagesProjectionTable, mailAccountsProjectionTable } from "../index.ts";
import {
  adminFor,
  connectInMemoryAccount,
  createMailSupervisor,
  type MailTestStack,
  rawMsg,
  setupMailStack,
} from "./mail-test-support.ts";

let env: MailTestStack;

beforeAll(async () => {
  env = await setupMailStack({ withFiles: true });
  await unsafePushTables(env.stack.db, { tenantMembershipsTable });
});

afterAll(async () => {
  await env.stack.cleanup();
  resetPiiSubjectKmsForTests();
});

beforeEach(() => {
  resetInboundInMemory();
});

async function connectOwnedAccount(
  admin: ReturnType<typeof adminFor>,
  address: string,
  ownerUserId: string | null,
): Promise<string> {
  const accountId = await connectInMemoryAccount(env.stack, admin, address);
  if (ownerUserId !== null) {
    await updateRows(
      env.stack.db,
      mailAccountsProjectionTable,
      { ownerUserId },
      { id: accountId },
      { projectionOnly: "marks the mailbox personal without the OAuth connect flow" },
    );
  }
  await seedInboundMessage(accountId, rawMsg({ providerMessageId: `msg-${accountId}` }));
  return accountId;
}

async function messageCountOf(accountId: string): Promise<number> {
  const rows = await selectMany(env.stack.db, inboundMessagesProjectionTable, { accountId });
  return rows.length;
}

describe("personal mailbox of a removed member", () => {
  test("is not fetched, while the mailbox of a member and a shared mailbox are", async () => {
    const admin = adminFor(4501);
    const memberId = crypto.randomUUID();
    const removedId = crypto.randomUUID();
    await seedTenantMembership(env.stack.db, {
      userId: memberId,
      tenantId: admin.tenantId,
      roles: ["User"],
    });

    const memberAccount = await connectOwnedAccount(admin, "member@tenant.example", memberId);
    const removedAccount = await connectOwnedAccount(admin, "removed@tenant.example", removedId);
    const sharedAccount = await connectOwnedAccount(admin, "shared@tenant.example", null);

    const lines: string[] = [];
    await createMailSupervisor(env.stack, { log: (line) => lines.push(line) }).pollOnce();

    expect(await messageCountOf(memberAccount)).toBe(1);
    expect(await messageCountOf(sharedAccount)).toBe(1);
    expect(await messageCountOf(removedAccount)).toBe(0);
    expect(lines.some((line) => line.includes(removedAccount) && line.includes("member"))).toBe(
      true,
    );
  });

  test("membership in another tenant does not keep the mailbox alive", async () => {
    const admin = adminFor(4502);
    const otherAdmin = adminFor(4503);
    const ownerId = crypto.randomUUID();
    await seedTenantMembership(env.stack.db, {
      userId: ownerId,
      tenantId: otherAdmin.tenantId,
      roles: ["User"],
    });

    const account = await connectOwnedAccount(admin, "elsewhere@tenant.example", ownerId);
    await createMailSupervisor(env.stack).pollOnce();

    expect(await messageCountOf(account)).toBe(0);
  });
});
