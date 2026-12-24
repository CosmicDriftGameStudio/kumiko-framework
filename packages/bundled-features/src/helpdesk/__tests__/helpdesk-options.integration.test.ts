// What the options of createHelpdeskFeature and the optional neighbours change: one app per block.
import { describe, expect, test } from "bun:test";
import { outcomeOf } from "@cosmicdrift/kumiko-testing/helpers";
import { TierEngineHandlers } from "../../tier-engine/web/constants.ts";
import {
  HelpdeskConfigKeys,
  HelpdeskErrors,
  HelpdeskHandlers,
  HelpdeskQueries,
} from "../web/constants.ts";
import { helpdeskStage, PHONE } from "./helpdesk-test-stack.ts";

describe("required phone and no limit per address", () => {
  const app = helpdeskStage({ fields: { phone: "required" }, emailRateLimits: [] });

  test("a submit without phone is refused", async () => {
    expect(await outcomeOf(await app.submit())).toBe(`422 ${HelpdeskErrors.phoneRequired}`);
    expect(await app.requests()).toEqual([]);
  });

  test("with a phone the request is stored and the phone kept", async () => {
    await app.submitted({ phone: PHONE });
    expect((await app.requests()).map((row) => row["phone"])).toEqual([PHONE]);
  });

  test("the same address can submit more than three times a day", async () => {
    const statuses = await app.submitTimes(4, { email: "same@example.com", phone: PHONE });
    expect(statuses).toEqual([200, 200, 200, 200]);
    expect(await app.requests()).toHaveLength(4);
  });
});

describe("default spam timing", () => {
  // Default minSubmitSeconds (3) stays in force; only the proof-of-work cost is lowered.
  const app = helpdeskStage({
    spamProtection: { proofOfWorkBits: 8 },
    fields: { phone: "required" },
  });

  test("a submit right after the challenge is silently dropped", async () => {
    expect((await app.submit({ phone: PHONE })).status).toBe(200);
    expect(await app.requests()).toEqual([]);
  });
});

describe("optional phone and a link to the request", () => {
  const requestLink = (id: string) => `https://admin.example.com/helpdesk/${id}`;
  const app = helpdeskStage({ fields: { phone: "optional" }, requestLink });
  const sender = {
    name: "Zelda Fitzgerald",
    email: "zelda.fitz@example.com",
    phone: "+49 30 7654321",
    message: "Where is my invoice 4711?\nSecond line with https://evil.example/phish",
  };

  function expectNoPersonalData(text: string): void {
    const { name, email, phone } = sender;
    for (const secret of [name, email, phone, "Where is my invoice", "4711", "evil.example"]) {
      expect(text).not.toContain(secret);
    }
  }

  test("a submit and a report work with and without a phone number", async () => {
    const reporter = await app.seedReporter("rita@example.com");
    const ids = [
      await app.submitted(),
      await app.submitted({ phone: PHONE }),
      await app.report(reporter),
      await app.report(reporter, { phone: PHONE }),
    ];
    const phones = new Map((await app.requests()).map((row) => [row["id"], row["phone"] ?? null]));
    expect(ids.map((id) => phones.get(id))).toStrictEqual([null, PHONE, null, PHONE]);
  });

  test("admin mail and Telegram name only the kind, the app and the link", async () => {
    await app.configureTelegram();
    const link = requestLink(await app.submitted({ kind: "question", ...sender }));

    const [adminMail] = app.mailsTo("admin1@example.com");
    const adminText = `${adminMail?.subject}\n${adminMail?.html}\n${adminMail?.text ?? ""}`;
    expect(adminMail?.subject).toBe("New question on Acme");
    expect(adminText).toContain(link);
    expectNoPersonalData(adminText);

    const chatText = String(app.telegramMessages()[0]?.bodyText);
    expect(chatText).toContain("New question on Acme");
    expect(chatText).toContain(link);
    expectNoPersonalData(chatText);
  });

  test("a report notifies the same way and the reporter still gets a copy", async () => {
    await app.configureTelegram();
    const reporter = await app.seedReporter(sender.email);
    await app.report(reporter, { subject: "Invoice 4711 broken", message: sender.message });

    const [adminMail] = app.mailsTo("admin1@example.com");
    expect(adminMail?.subject).toBe("New problem report on Acme");
    expectNoPersonalData(`${adminMail?.subject}\n${adminMail?.html}`);
    expect(app.mailsTo(sender.email)[0]?.html).toContain("Where is my invoice 4711?");
  });
});

describe("without the telegram option", () => {
  const app = helpdeskStage({ telegram: false });

  test("registers no telegram config key and no send-test handler", async () => {
    const chat = { key: HelpdeskConfigKeys.telegramChat, value: "-100123", scope: "system" };
    const refused = await app.stack.http.writeErr("config:write:set", chat, app.admin);
    expect(refused.httpStatus).toBeGreaterThanOrEqual(400);
    const sendTest = await app.stack.http.writeErr(HelpdeskHandlers.sendTest, {}, app.admin);
    expect(sendTest.httpStatus).toBe(404);
  });

  test("a request is mailed to the admins and never sent to Telegram", async () => {
    const id = await app.submitted();
    expect(app.mailsTo("admin1@example.com")).toHaveLength(1);
    expect(app.telegram.requests).toEqual([]);
    const delivery = await app.stack.http.queryOk<{ rows: { channel: string }[] }>(
      HelpdeskQueries.requestDelivery,
      { id },
      app.admin,
    );
    expect(delivery.rows.map((row) => row.channel)).toEqual(["email"]);
  });
});

describe("with the tier-engine mounted", () => {
  const app = helpdeskStage({}, { tierEngine: true });

  test("a report carries the display name of the plan, or none without a tier", async () => {
    const planned = await app.seedReporter("rita@example.com");
    const unplanned = await app.seedReporter("otto@example.com");
    const tier = { tenantId: planned.tenantId, tier: "team" };
    await app.stack.http.writeOk(TierEngineHandlers.setTenantTier, tier, app.admin);
    const ids = [await app.report(planned), await app.report(unplanned)];

    const rows = await app.requests();
    const plans = new Map(rows.map((row) => [row["id"], row["reporterTenantPlan"] ?? null]));
    expect(ids.map((id) => plans.get(id))).toStrictEqual(["Team", null]);
  });
});

describe("with mail sent by the delivery job", () => {
  const app = helpdeskStage({}, { jobConsumer: true, queuedMail: true });

  // The "new request" mail goes out in the system tenant, where this operator is no member.
  test("a SystemAdmin who is only a member of another tenant gets the mail", async () => {
    await app.seedRoamingAdmin("operator@example.com");
    await app.submitted();
    await app.stack.drainJobs();
    expect(app.mailsTo("operator@example.com")).toHaveLength(1);
  });
});
