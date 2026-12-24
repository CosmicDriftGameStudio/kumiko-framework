// An app that names its own roles (a property manager app, say): the mail handlers answer to those
// roles instead of "User" and "TenantAdmin", through the whole stack including the file download.
// The system user is in none of them, and what the supervisor and the OAuth callback write as the
// system user must still be accepted.

import { beforeAll, describe, expect, test } from "bun:test";
import type { SessionUser } from "@cosmicdrift/kumiko-framework/engine";
import {
  colleagueOf,
  patchFileInstanceofForBunTest,
  userOfNewTenant,
} from "@cosmicdrift/kumiko-testing/helpers";
import { ImapHandlers } from "../../inbound-provider-imap/constants.ts";
import { createInboundProviderImapFeature } from "../../inbound-provider-imap/feature.ts";
import { seedRejectedInboundMessage } from "../../inbound-provider-inmemory/index.ts";
import { createUserFeature } from "../../user/feature.ts";
import { inboundMessageAggregateId } from "../aggregate-id.ts";
import {
  INBOUND_MAIL_FOUNDATION_FEATURE,
  InboundMailFoundationHandlers,
  InboundMailFoundationQueries,
  InboundMailLastErrors,
} from "../constants.ts";
import { INBOUND_MESSAGE_AGGREGATE_TYPE } from "../events.ts";
import { accountPayload, mailStackForSuite } from "./mail-stage.ts";

const ROLES = { userRoles: ["PropertyManager"], adminRoles: ["Admin"] } as const;
const MESSAGE_DETAIL = [
  INBOUND_MAIL_FOUNDATION_FEATURE,
  "query",
  INBOUND_MESSAGE_AGGREGATE_TYPE,
  "detail",
].join(":");
const { connectAccount, disconnectAccount, updateAccount } = InboundMailFoundationHandlers;
const { listMessages, messageContent } = InboundMailFoundationQueries;

beforeAll(patchFileInstanceofForBunTest);

const mail = mailStackForSuite({
  roles: ROLES,
  features: [createUserFeature(), createInboundProviderImapFeature(ROLES)],
});

const appAdmin = () => userOfNewTenant(["Admin"]);
const managerOf = (admin: SessionUser) => colleagueOf(admin, ["PropertyManager"]);

describe("people", () => {
  test("a member role reads shared mail and its attachment, a bare User nothing", async () => {
    const admin = appAdmin();
    const manager = managerOf(admin);
    const accountId = await mail.connect(admin);
    const data = new TextEncoder().encode("%PDF-1.4 configured roles");
    await mail.seed(accountId, "cfg-1", {
      text: "hello",
      attachments: [{ fileName: "plan.pdf", mimeType: "application/pdf", data }],
    });
    await mail.supervisor().pollOnce();
    const messageId = inboundMessageAggregateId(accountId, "cfg-1");

    const { http, app, jwt } = mail.stack;
    const list = await http.queryOk<{ rows: unknown[] }>(listMessages, { accountId }, manager);
    expect(list.rows).toHaveLength(1);
    expect(await http.queryOk(MESSAGE_DETAIL, { id: messageId }, manager)).toMatchObject({
      id: messageId,
    });
    const { attachmentFileIds } = await http.queryOk<{ attachmentFileIds: string[] }>(
      messageContent,
      { messageId },
      manager,
    );
    expect(attachmentFileIds).toHaveLength(1);
    const download = await app.request(`/api/files/${attachmentFileIds[0]}`, {
      headers: { Authorization: `Bearer ${await jwt.sign(manager)}` },
    });
    expect(download.status).toBe(200);

    const user = colleagueOf(admin, ["User"]);
    const denied = [
      await http.queryErr(listMessages, { accountId }, user),
      await http.queryErr(messageContent, { messageId }, user),
      await http.queryErr(MESSAGE_DETAIL, { id: messageId }, user),
    ];
    expect(denied.map(({ httpStatus }) => httpStatus)).toEqual([403, 403, 403]);
  });

  test("the configured admin role manages mailboxes, TenantAdmin and members do not", async () => {
    const admin = appAdmin();
    const tenantAdmin = colleagueOf(admin);
    const manager = managerOf(admin);
    const accountId = await mail.connect(admin);
    const statusFor = async (user: SessionUser, handler: string, payload: object) =>
      (await mail.stack.http.write(handler, payload, user)).status;
    const rename = { accountId, displayName: "Renamed" };
    const another = accountPayload({ address: "x@tenant.example" });

    expect([
      await statusFor(tenantAdmin, updateAccount, rename),
      await statusFor(tenantAdmin, connectAccount, another),
      await statusFor(tenantAdmin, ImapHandlers.connectMailbox, {}),
      await statusFor(manager, connectAccount, another),
      await statusFor(manager, disconnectAccount, { accountId }),
    ]).toEqual([403, 403, 403, 403, 403]);
    expect([
      await statusFor(admin, updateAccount, rename),
      await statusFor(admin, disconnectAccount, { accountId }),
    ]).toEqual([200, 200]);
  });
});

describe("the system user", () => {
  test("degrades a mailbox with a quarantined mail", async () => {
    const accountId = await mail.connect(appAdmin());
    await mail.seed(accountId, "good", { text: "fine" });
    seedRejectedInboundMessage(accountId, "poison");
    const log: string[] = [];

    await mail.supervisor({ log: (line) => log.push(line) }).pollOnce();

    expect(log.filter((line) => line.includes("was rejected"))).toEqual([]);
    expect(await mail.accountRow(accountId)).toMatchObject({
      status: "degraded",
      lastError: InboundMailLastErrors.messageQuarantined,
    });
  });

  test("sets the system-only fields of an account", async () => {
    const admin = appAdmin();
    const accountId = await mail.connect(admin);
    const changes = { watchState: "watching", reason: "watch_supervisor" };

    await mail.updateAsSystem(admin, { accountId, ...changes });

    expect((await mail.accountRow(accountId))["watchState"]).toBe("watching");
  });

  test("connects a shared mailbox and reactivates it, as the OAuth callback does", async () => {
    const admin = appAdmin();
    const { tenantId } = admin;
    const connected = await mail.dispatchWrite({
      handlerQn: connectAccount,
      payload: accountPayload(),
      tenantId,
    });
    expect(connected.isSuccess).toBe(true);
    const [accountId = ""] = (await mail.listedAccounts(admin)).keys();
    const failed = { status: "auth_error", reason: "oauth_refresh" };
    await mail.updateAsSystem(admin, { accountId, ...failed });
    await mail.storeCredential(admin, accountId);

    const handlerQn = InboundMailFoundationHandlers.reactivateAccount;
    const written = await mail.dispatchWrite({ handlerQn, payload: { accountId }, tenantId });
    expect(written.isSuccess).toBe(true);
    expect((await mail.accountRow(accountId))["status"]).toBe("active");
  });
});
