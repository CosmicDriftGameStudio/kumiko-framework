// § 312k "this cancellation was not me": the signed link in the receipt of a matched declaration.

import { describe, expect, test } from "bun:test";
import { createSystemUser } from "@cosmicdrift/kumiko-framework/engine";
import { generateId } from "@cosmicdrift/kumiko-framework/utils";
import { expectSuccess, waitFor } from "@cosmicdrift/kumiko-testing/helpers";
import { storedTenant } from "../../__tests__/account-stage.ts";
import { REVOCATION_PATHS } from "../consumer-protection/termination-revoke.ts";
import { contractTerminationReference, SubscriptionFoundationHandlers } from "../web/constants.ts";
import { BASE_URL } from "./billing-stage.ts";
import {
  ACCOUNT_TERMINATION,
  htmlOf,
  NOW,
  newEmail,
  terminationSuite,
  WITHOUT_RESUME,
} from "./termination-stack.ts";

const NOT_ME = "Kündigung zurücknehmen";
const ACCOUNT_NAME = "Quirkmann Werke";
const REVOKED = "Die Kündigung ist zurückgenommen";

const shop = terminationSuite();
const { stack, cancelled, resumed, declare, mailsTo, operatorMails } = shop;

const revokeLinkFor = (email: string, index = 0): URL => {
  const href = /href="([^"]*zuruecknehmen[^"]*)"/.exec(mailsTo(email)[index]?.html ?? "")?.[1];
  if (!href) throw new Error(`no revoke link for ${email}`);
  // The mail encodes the separators of the query; a mail client decodes them.
  return new URL(href.replaceAll("&amp;", "&").replaceAll("&#x3D;", "="));
};
const revoke = (link: URL, change: Record<string, string> = {}) =>
  shop.postForm(REVOCATION_PATHS.de, { ...Object.fromEntries(link.searchParams), ...change });

/** A subscriber whose contract somebody cancelled, the revoke link and an empty mailbox. */
const cancelledContract = async (providerName?: string) => {
  const tenants = [await storedTenant(stack, ACCOUNT_NAME)];
  const admin = await shop.subscriber({ tenants }, { ...(providerName && { providerName }) });
  const { requestId } = await declare({ email: admin.email });
  const link = revokeLinkFor(admin.email);
  expect(mailsTo(admin.email)[0]?.html).toContain(`Konto: ${ACCOUNT_NAME}`);
  expect(mailsTo(admin.email)[0]?.html).toContain(
    `Vorgangsnummer: ${contractTerminationReference(requestId)}`,
  );
  expect(cancelled.map((call) => call.providerSubscriptionId)).toEqual([admin.subscriptionId]);
  shop.mails.length = 0;
  return { ...admin, requestId, link };
};

test("only a matched declaration gets the link; the token is stored as a hash", async () => {
  const admin = await shop.subscriber();
  const { requestId } = await declare({ email: admin.email });
  const link = revokeLinkFor(admin.email);
  const token = link.searchParams.get("t") ?? "";
  expect(link.origin).toBe(BASE_URL);
  expect(link.pathname).toBe(REVOCATION_PATHS.de);
  expect(link.searchParams.get("r")).toBe(requestId);
  expect(link.searchParams.get("tenant")).toBe(admin.tenantId);
  expect(token).not.toBe("");
  expect(mailsTo(admin.email)[0]?.html).toContain(NOT_ME);
  const [declared] = await admin.declared();
  expect(declared?.payload["revocationTokenHash"]).toHaveLength(64);
  expect(JSON.stringify(declared?.payload)).not.toContain(token);

  const unknown = newEmail();
  await declare({ email: unknown });
  expect(mailsTo(unknown)).toHaveLength(1);
  expect(mailsTo(unknown)[0]?.html).not.toContain("zuruecknehmen");
  expect(mailsTo(unknown)[0]?.html).not.toContain(NOT_ME);
});

describe("the revoke page", () => {
  test("asks first and changes nothing", async () => {
    const { link, revoked } = await cancelledContract();
    const response = await shop.page(`${link.pathname}${link.search}`);
    expect(response.headers.get("x-frame-options")).toBe("DENY");
    expect(response.headers.get("referrer-policy")).toBe("no-referrer");
    const html = await htmlOf(response);
    expect(html).toContain('type="hidden" name="t"');
    expect(html).toContain("Kündigung zurücknehmen?");
    for (const label of ["Konto", "Tarif", "Eingegangen am", "Vorgangsnummer"]) {
      expect(html).toContain(`<th scope="row">${label}</th>`);
    }
    expect(html).toContain(`<td>${ACCOUNT_NAME}</td>`);
    expect(html).toContain(contractTerminationReference(link.searchParams.get("r") ?? ""));
    expect(await revoked()).toEqual([]);
    expect(resumed).toEqual([]);
  });

  test("shows no contract to a wrong token", async () => {
    const { link } = await cancelledContract();
    link.searchParams.set("t", "wrong");
    const html = await htmlOf(await shop.page(`${link.pathname}${link.search}`), 400);
    expect(html).toContain("Link ungültig");
    expect(html).not.toContain('<th scope="row">');
  });

  test("resumes, records and tells the operator once, however often it is sent", async () => {
    const { link, revoked, requestId, subscriptionId } = await cancelledContract();
    for (const answer of [REVOKED, "Schon zurückgenommen"]) {
      expect(await htmlOf(await revoke(link))).toContain(answer);
      await stack.drainJobs();
      expect(resumed).toEqual([subscriptionId]);
      expect((await revoked()).map(({ payload }) => payload["requestId"])).toEqual([requestId]);
      expect(operatorMails()).toHaveLength(1);
      expect(operatorMails()[0]?.html).toContain("Postfachinhaber");
    }
  });

  test("answers every wrong link alike and revokes nothing", async () => {
    const { link, revoked } = await cancelledContract();
    const answers = [
      await revoke(link, { t: `${link.searchParams.get("t")}x` }),
      await revoke(link, { r: generateId() }),
      await revoke(link, { tenant: crypto.randomUUID() }),
      await shop.postForm(REVOCATION_PATHS.de, {}),
    ];
    const pages = await Promise.all(answers.map((answer) => htmlOf(answer, 400)));
    expect(pages[0]).toContain("Link ungültig");
    expect(new Set(pages).size).toBe(1);
    expect(await revoked()).toEqual([]);
    expect(resumed).toEqual([]);
  });

  test("refuses a declaration stored without a token", async () => {
    const { tenantId, revoked } = await shop.subscriber();
    const requestId = generateId();
    const stored = await stack.dispatcher.write(
      SubscriptionFoundationHandlers.declareContractTermination,
      { requestId, ...ACCOUNT_TERMINATION, receivedAtIso: NOW.toString(), locale: "de" },
      createSystemUser(tenantId),
    );
    expectSuccess(stored);
    await stack.drainJobs();

    const fields = { r: requestId, t: "anything", tenant: tenantId };
    await htmlOf(await shop.postForm(REVOCATION_PATHS.de, fields), 400);
    expect(await revoked()).toEqual([]);
  });

  test("is too late once the contract has ended", async () => {
    const { link, revoked } = await cancelledContract();
    shop.clock.now = NOW.add({ hours: 24 * 400 });
    expect(await htmlOf(await revoke(link))).toContain("Zu spät für die Rücknahme");
    expect(resumed).toEqual([]);
    expect(await revoked()).toEqual([]);
  });

  test.each([
    ["cannot resume", WITHOUT_RESUME, "manuell zurücknehmen"],
    ["fails to resume", undefined, "konnte nicht zurückgenommen werden"],
  ])("leaves it to the operator when the provider %s", async (_case, providerName, notice) => {
    const { link, revoked } = await cancelledContract(providerName);
    shop.failing.add("resume");
    await htmlOf(await revoke(link));
    await stack.drainJobs();
    expect(await revoked()).toHaveLength(1);
    expect(resumed).toEqual([]);
    expect(operatorMails()[0]?.html).toContain(notice);
  });
});

describe("several declarations for one contract", () => {
  test("resume it only when the last of them is revoked", async () => {
    const { email, link, revoked, subscriptionId } = await cancelledContract();
    await declare({ email });
    const secondLink = revokeLinkFor(email);
    expect(cancelled).toHaveLength(2);

    await revoke(link);
    await stack.drainJobs();
    expect(resumed).toEqual([]);
    expect(await revoked()).toHaveLength(1);

    await revoke(secondLink);
    await stack.drainJobs();
    expect(resumed).toEqual([subscriptionId]);
    expect(await revoked()).toHaveLength(2);
  });

  /** Declares, stops at the provider's cancel, sends the revocation meanwhile and lets both end. */
  const revokeDuringCancel = async (email: string, linkOf: () => Promise<URL> | URL) => {
    const hold = shop.holdNextCancel();
    await htmlOf(await shop.requestTermination({ email }));
    const draining = stack.drainJobs();
    await hold.reached;
    const revoking = revoke(await linkOf());
    hold.release();
    expect(await htmlOf(await revoking)).toContain(REVOKED);
    await draining;
    await stack.drainJobs();
  };

  test("a revocation during its own cancellation waits for it and resumes", async () => {
    const { email, subscriptionId, requested, revoked } = await shop.subscriber();
    await revokeDuringCancel(email, async () => {
      await waitFor(() => mailsTo(email).length > 0);
      return revokeLinkFor(email);
    });
    expect(cancelled).toHaveLength(1);
    expect(resumed).toEqual([subscriptionId]);
    expect(await requested()).toHaveLength(1);
    expect(await revoked()).toHaveLength(1);
  });

  test("a revocation during another cancellation does not undo that one", async () => {
    const { email, link, requested, revoked } = await cancelledContract();
    await revokeDuringCancel(email, () => link);
    expect(cancelled).toHaveLength(2);
    expect(resumed).toEqual([]);
    expect(await requested()).toHaveLength(2);
    expect(await revoked()).toHaveLength(1);
  });
});
