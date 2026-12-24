import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { selectMany, table, uuid } from "@cosmicdrift/kumiko-framework/db";
import type { HandlerContext } from "@cosmicdrift/kumiko-framework/engine";
import { registerMailTranslations } from "@cosmicdrift/kumiko-framework/i18n";
import { localeDeBundle } from "@cosmicdrift/kumiko-locale-de";
import { outcomeOf } from "@cosmicdrift/kumiko-testing/helpers";
import { answersInTurn, bearer, mailsTo } from "../../auth-email-password/__tests__/auth-stage.ts";
import { restoreFetch, routeFetchToStack } from "../../shared/__tests__/fetch-test-utils.ts";
import { waitlistDb } from "../lib.ts";
import { submitToWaitlist } from "../static-submit.ts";
import { WAITLIST_FIELD_LIMITS } from "../web/constants.ts";
import { NO_IP_LIMIT, waitlistStage } from "./waitlist-stage.ts";

registerMailTranslations("de", localeDeBundle);

const OPS = "ops@example.com";
const answers = (status: string, times: number) => Array<string>(times).fill(status);

describe("a submit", () => {
  type Recipient = (ctx: HandlerContext) => Promise<string | null>;
  let recipient: Recipient;
  let recipientReads = 0;
  const stage = waitlistStage({
    appName: "Acme",
    // Async on purpose: apps read the recipient from config, which only resolves async.
    notifyRecipient: async (ctx) => {
      recipientReads += 1;
      return recipient(ctx);
    },
  });
  const { stack, sentMails, submit, entries, mailCount } = stage;
  beforeEach(() => {
    recipient = async () => null;
    recipientReads = 0;
  });

  test("of an anonymous visitor stores the entry and sends a confirmation mail", async () => {
    const response = await submit("ada@example.com", { company: "Analytical Engines" });
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ isSuccess: true });

    expect(await entries()).toMatchObject([{ status: "pending", company: "Analytical Engines" }]);
    const confirmations = mailsTo(sentMails, "ada@example.com");
    expect(confirmations).toHaveLength(1);
    // Anyone can submit any address, so the mail must not carry submitted text.
    expect(confirmations[0]?.html).toBeString();
    expect(confirmations[0]?.html).not.toContain("Ada Lovelace");
  });

  test("of a listed address in another case answers alike, without new row or mail", async () => {
    const first = await submit("dup@example.com");
    const second = await submit("DUP@Example.com");

    expect([first.status, second.status]).toEqual([200, 200]);
    expect(await second.json()).toEqual(await first.json());
    expect(await entries()).toHaveLength(1);
    expect(sentMails.map(({ to }) => to)).toEqual(["dup@example.com"]);
  });

  test("of one address three times at once stores a single entry and sends one mail", async () => {
    const emails = ["race@example.com", "Race@example.com", "RACE@example.com"];
    const responses = await Promise.all(emails.map((email) => submit(email)));

    expect(responses.map(({ status }) => status)).toEqual([200, 200, 200]);
    expect(await entries()).toHaveLength(1);
    expect(sentMails.map(({ to }) => to)).toEqual(["race@example.com"]);
  });

  test("of a signed-in caller with an app-specific role is not turned away", async () => {
    const { token } = await stage.signIn(
      await stage.accountInNewTenant({ roles: ["Hausmeister"] }),
    );

    const response = await submit("jonas.becker@example.com", {}, bearer(token));

    expect(await outcomeOf(response)).toBe("200");
    expect(await entries()).toMatchObject([{ email: "jonas.becker@example.com" }]);
  });

  test("keeps the line breaks of a message and a name of the full length", async () => {
    const message = "line1\r\nline2\tx";
    const name = "x".repeat(WAITLIST_FIELD_LIMITS.name);
    expect(await outcomeOf(await submit("full@example.com", { message, name }))).toBe("200");
    expect(await entries()).toMatchObject([{ message, name }]);
  });

  test.each<[string, Record<string, string>]>([
    ["an invalid address", { email: "not-an-email" }],
    ["an over-long name", { name: "x".repeat(WAITLIST_FIELD_LIMITS.name + 1) }],
    ["CR/LF in the name", { name: "Ada\r\nBcc: x@evil.test" }],
    ["CR/LF in the company", { company: "Ada\r\nBcc: x@evil.test" }],
    ["CR/LF in the portfolio", { portfolio: "Ada\r\nBcc: x@evil.test" }],
    ["a control character in the message", { message: "a\u0000b" }],
  ])("with %s is refused and stores nothing", async (_case, fields) => {
    expect(await outcomeOf(await submit("inject@example.com", fields))).toBe(
      "400 validation_error",
    );
    expect(await entries()).toEqual([]);
    expect(sentMails).toEqual([]);
  });

  test("is limited per address, and a spoofed forwarded entry does not escape it", async () => {
    const statuses = await answersInTurn(6, (attempt) => {
      const from = { "x-forwarded-for": `10.0.0.${attempt}, 203.0.113.50` };
      return submit(`rl${attempt}@example.com`, {}, from);
    });
    expect(statuses).toEqual([...answers("200", 5), "429 rate_limited"]);
  });

  test("is limited to three per mail address in any case, even from fresh IPs", async () => {
    const emails = ["Cap@example.com", "cap@example.com", "CAP@example.com", "cap@Example.com"];
    const statuses = await answersInTurn(4, (attempt) => submit(emails[attempt] ?? ""));
    expect(statuses).toEqual([...answers("200", 3), "429 rate_limited"]);
  });

  test("notifies the notifyRecipient address, and nobody for null", async () => {
    recipient = async () => OPS;
    await submit("notice1@example.com");
    expect(mailCount(OPS)).toBe(1);

    recipient = async () => null;
    await submit("notice2@example.com");
    expect(mailCount(OPS)).toBe(1);
    expect(recipientReads).toBe(2);
    expect(await entries()).toHaveLength(2);
  });

  const missingTable = table("read_waitlist_missing_config", { id: uuid("id").primaryKey() });
  test.each<[string, Recipient]>([
    [
      "throws",
      async () => {
        throw new Error("config down");
      },
    ],
    [
      "fails in SQL",
      async (ctx) => {
        await selectMany(waitlistDb(ctx), missingTable, {});
        return OPS;
      },
    ],
  ])("succeeds without a notice when notifyRecipient %s", async (_case, failing) => {
    recipient = failing;
    expect(await outcomeOf(await submit("resolver@example.com"))).toBe("200");
    expect(recipientReads).toBe(1);
    expect(await entries()).toMatchObject([{ email: "resolver@example.com" }]);
    expect(sentMails.map(({ to }) => to)).toEqual(["resolver@example.com"]);
  });

  describe("from a static site", () => {
    beforeEach(() => routeFetchToStack(stack));
    afterEach(restoreFetch);
    const ada = { name: "Ada Lovelace", email: "ada@static.test", locale: "en" };

    test("registers the entry and sends the confirmation mail", async () => {
      const form = { ...ada, company: "", message: "Hello", website: "" };
      expect(await submitToWaitlist(form)).toEqual({ kind: "success", data: undefined });
      const { name, email } = ada;
      expect(await entries()).toMatchObject([{ name, email, message: "Hello", status: "pending" }]);
      expect(mailCount(email)).toBe(1);
    });

    test("with a filled honeypot reads as success, but stores and mails nothing", async () => {
      const website = "https://spam.example";
      const answer = await submitToWaitlist({ ...ada, website });
      expect(answer).toEqual({ kind: "success", data: undefined });
      expect(await outcomeOf(await submit("bot@example.com", { website }))).toBe("200");
      expect(await entries()).toEqual([]);
      expect(sentMails).toEqual([]);
    });

    test("with an invalid address is a failure", async () => {
      const answer = await submitToWaitlist({ ...ada, email: "not-an-email" });
      expect(answer).toMatchObject({ kind: "failure", reason: "validation_error" });
    });
  });
});

describe("with both limits switched off", () => {
  const { submit } = waitlistStage({ emailRateLimits: [], rateLimit: NO_IP_LIMIT });

  test("one visitor may submit one address again and again", async () => {
    const from = { "x-forwarded-for": "198.51.100.9" };
    const statuses = await answersInTurn(8, () => submit("open@example.com", {}, from));
    expect(statuses).toEqual(answers("200", 8));
  });
});

describe("with a limit and an admin language of its own", () => {
  const { submit, sentMails } = waitlistStage({
    rateLimit: { per: "ip+handler", limit: 2, windowSeconds: 600 },
    notifyRecipient: () => OPS,
    adminLocale: "de",
  });

  test("the limit replaces the default", async () => {
    const from = { "x-forwarded-for": "198.51.100.9" };
    const statuses = await answersInTurn(3, (n) => submit(`l${n}@example.com`, {}, from));
    expect(statuses).toEqual(["200", "200", "429 rate_limited"]);
  });

  test("the admin notice follows adminLocale, not the entrant's form or request", async () => {
    await submit("ada-es@example.com", { locale: "es" }, { "accept-language": "es-ES" });
    expect(mailsTo(sentMails, OPS).map(({ subject }) => subject)).toEqual([
      "Neuer Wartelisten-Eintrag: Ada Lovelace",
    ]);
  });
});

describe("while the rate-limit backend is down", () => {
  const outage = async () => {
    throw new Error("ECONNREFUSED redis");
  };
  const rateLimit = { enforce: outage, enforceAll: outage, check: outage, peek: outage };
  const { submit, entries, sentMails } = waitlistStage({ appName: "Acme" }, { rateLimit });

  test("a submit answers 503 and stores nothing", async () => {
    const response = await submit("outage@example.com");
    expect(await outcomeOf(response)).toBe("503 rate_limit_unavailable");
    expect(await entries()).toEqual([]);
    expect(sentMails).toEqual([]);
  });
});
