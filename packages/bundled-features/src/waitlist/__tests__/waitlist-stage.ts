// Shared stage of the waitlist tests: visitors submit over HTTP, the platform operator decides,
// and the invited sign up with the mailed token.

import { beforeEach } from "bun:test";
import { selectMany } from "@cosmicdrift/kumiko-framework/db";
import { type SessionUser, SYSTEM_TENANT_ID } from "@cosmicdrift/kumiko-framework/engine";
import { eventsTable } from "@cosmicdrift/kumiko-framework/event-store";
import { TestUsers } from "@cosmicdrift/kumiko-framework/seeding";
import { outcomeOf, resetTestTables } from "@cosmicdrift/kumiko-testing/helpers";
import type { TestStack } from "@cosmicdrift/kumiko-testing/stack";
import { PASSWORD } from "../../__tests__/account-stage.ts";
import { userDataRightsFeatures } from "../../__tests__/feature-bundles.ts";
import {
  answerOf,
  authStackForSuite,
  INVITE,
  mailsTo,
  SIGNUP,
} from "../../auth-email-password/__tests__/auth-stage.ts";
import { tenantComplianceProfileTable } from "../../compliance-profiles/index.ts";
import { tenantInvitationsTable } from "../../tenant/invitation-table.ts";
import { tenantMembershipsTable } from "../../tenant/membership-table.ts";
import { tenantTable } from "../../tenant/schema/tenant.ts";
import { userTable } from "../../user/schema/user.ts";
import { waitlistEntryTable } from "../entity.ts";
import { createWaitlistFeature } from "../feature.ts";
import type { WaitlistOptions } from "../options.ts";
import { WaitlistHandlers } from "../web/constants.ts";

export const operator: SessionUser = TestUsers.systemAdmin;
export const NO_IP_LIMIT = {
  disabled: true,
  reason: "a CDN throttles the route upstream",
} as const;
const CHANGED_TABLES = [
  eventsTable,
  userTable,
  tenantTable,
  tenantMembershipsTable,
  tenantInvitationsTable,
  tenantComplianceProfileTable,
  waitlistEntryTable,
];
/** Visitors may submit without a session; the last proxy hop names their address. */
export const PUBLIC_ACCESS = {
  anonymousAccess: { defaultTenantId: SYSTEM_TENANT_ID },
  trustedProxyHops: 1,
};

/** What visitors and the operator do on a stack that mounts the waitlist. */
export function waitlistSteps(stack: TestStack, sentMails: readonly { readonly to: string }[]) {
  // Submits are limited per address in Redis, which outlives the emptied tables.
  beforeEach(() => stack.redis.flushNamespace());

  let visitors = 0;
  /** Each call comes from an address of its own unless `headers` name one. */
  function submit(email: string, fields: object = {}, headers: Record<string, string> = {}) {
    visitors += 1;
    const payload = { name: "Ada Lovelace", email, locale: "en", ...fields };
    const from = { "x-forwarded-for": `198.51.100.${visitors % 250}`, ...headers };
    return stack.http.raw("POST", "/api/write", { type: WaitlistHandlers.submit, payload }, from);
  }

  const entries = () => selectMany(stack.db, waitlistEntryTable, {});

  async function submitted(email: string, fields?: object): Promise<string> {
    const answer = await outcomeOf(await submit(email, fields));
    const id = (await entries()).find((entry) => entry["email"] === email)?.["id"];
    if (typeof id !== "string") throw new Error(`${email} answered ${answer} without an entry`);
    return id;
  }

  return {
    submit,
    entries,
    /** Submits and returns the id of the entry, which has to be stored in plain text. */
    submitted,
    mailCount: (email: string) => mailsTo(sentMails, email).length,
    outcome: async (handler: string, payload: object, user = operator) =>
      outcomeOf(await stack.http.write(handler, payload, user)),
  };
}

/** A stack with a waitlist, sign-up and invitations, emptied before each test. */
export function waitlistStage(
  options: WaitlistOptions = {},
  context: Record<string, unknown> = {},
) {
  const auth = authStackForSuite({
    ...PUBLIC_ACCESS,
    auth: { signup: SIGNUP, invite: INVITE },
    mails: true,
    features: [...userDataRightsFeatures(), createWaitlistFeature(options)],
    context,
  });
  const { stack, sentMails, post, mailedToken } = auth;
  // Not the whole stack: seeding the mail templates again would take longer than most tests.
  beforeEach(() => resetTestTables(stack.db, CHANGED_TABLES));
  const steps = waitlistSteps(stack, sentMails);

  const invite = (id: string) =>
    stack.http.writeOk<{ tenantId: string }>(WaitlistHandlers.invite, { id }, operator);

  /** A new account through the link of an invitation. */
  const acceptAsNewUser = async (token: string) =>
    answerOf(await post("invite-signup-complete", { token, password: PASSWORD }));

  async function invited(email: string, fields?: object) {
    const id = await steps.submitted(email, fields);
    const { tenantId } = await invite(id);
    return { id, tenantId, token: mailedToken(email) };
  }

  return {
    ...auth,
    ...steps,
    invite,
    invited,
    acceptAsNewUser,
    /** Submitted, invited and signed up. */
    async joined(email: string) {
      const { id, tenantId, token } = await invited(email);
      const answer = await acceptAsNewUser(token);
      if (answer !== "200") throw new Error(`accepting for ${email} answered ${answer}`);
      return { id, tenantId };
    },
  };
}
