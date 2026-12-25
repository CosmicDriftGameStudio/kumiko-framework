// The public contact form with the default options: what is stored, what is dropped, the limits.
import { describe, expect, test } from "bun:test";
import type { SessionUser } from "@cosmicdrift/kumiko-framework/engine";
import { outcomeOf } from "@cosmicdrift/kumiko-testing/helpers";
import { HelpdeskErrors, HelpdeskHandlers, HelpdeskQueries } from "../web/constants.ts";
import { helpdeskStage, PHONE, solved, unsolved } from "./helpdesk-test-stack.ts";

const app = helpdeskStage();

describe("submit", () => {
  test("stores the request, mails every SystemAdmin and confirms to the sender", async () => {
    await app.seedAdmin("admin2@example.com");
    const res = await app.submit({ email: "ada@example.com" });
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ data: { kind: "submitted" } });

    const stored = await app.requests();
    expect(stored).toHaveLength(1);
    expect(stored[0]).toMatchObject({
      status: "open",
      source: "website",
      subject: "How do I export my data?",
    });
    expect(app.mailsTo("admin1@example.com")).toHaveLength(1);
    expect(app.mailsTo("admin2@example.com")).toHaveLength(1);
    const confirmation = app.mailsTo("ada@example.com");
    expect(confirmation).toHaveLength(1);
    expect(confirmation[0]?.html).toContain("Acme");
    expect(confirmation[0]?.html).not.toContain("How do I export my data?");
  });

  test.each([
    ["a filled honeypot", async () => ({ website: "http://spam.example" })],
    ["an unknown challenge", async () => ({ challenge: "does-not-exist", nonce: "1" })],
    ["a wrong proof of work", async () => unsolved(await app.fetchChallenge())],
  ])("%s gets the success answer, but nothing is stored or sent", async (_case, spamFields) => {
    const res = await app.submit(await spamFields());
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ data: { kind: "submitted" } });
    expect(await app.requests()).toEqual([]);
    expect(app.sentMails).toEqual([]);
  });

  test("a challenge works once: its reuse answers 200 and stores nothing", async () => {
    const challenge = solved(await app.fetchChallenge());
    await app.submitted(challenge);
    expect((await app.submit({ ...challenge, email: "replay@example.com" })).status).toBe(200);
    expect(await app.requests()).toHaveLength(1);
    expect(app.mailsTo("replay@example.com")).toEqual([]);
  });

  test.each([
    { sent: "no name field", name: undefined },
    { sent: "an empty name", name: "  " },
  ])("$sent: the request shows the address instead of a name", async ({ name }) => {
    const email = "lea@hoffmann-it.example";
    await app.submitted({ email, name });
    const [request] = await app.requests();
    expect(request?.["name"]).toBe(email);
    expect(app.mailsTo(email)).toHaveLength(1);
    expect(JSON.stringify(app.sentMails)).not.toContain("undefined");
  });

  test("a phone number is refused while the phone field is off", async () => {
    const res = await app.submit({ phone: PHONE });
    expect(await outcomeOf(res)).toBe(`422 ${HelpdeskErrors.phoneNotAllowed}`);
    expect(await app.requests()).toEqual([]);
  });

  test("a signed-in caller with an app-specific role gets a challenge and submits", async () => {
    const email = "jonas.becker@hausverwaltung-nord.example";
    const hausmeister: SessionUser = { ...(await app.seedReporter(email)), roles: ["Hausmeister"] };
    const { http } = app.stack;
    const challenge = await http.queryOk<{ challenge: string; bits: number }>(
      HelpdeskQueries.challenge,
      {},
      hausmeister,
    );
    const message = "Lässt sich die Heizkostenabrechnung als PDF exportieren?";
    const fields = await app.formFields({ email, message, locale: "de", ...solved(challenge) });
    const data = await http.writeOk(HelpdeskHandlers.submit, fields, hausmeister);
    expect(data["kind"]).toBe("submitted");
    expect(await app.requests()).toHaveLength(1);
  });

  test("a lone carriage return ends the derived subject", async () => {
    await app.submitted({ message: "First line\rSecond line" });
    expect((await app.requests())[0]?.["subject"]).toBe("First line");
  });

  test("the stored page loses its query string and fragment", async () => {
    await app.submitted({ page: "/pricing?token=secret123&utm=x#section" });
    expect((await app.requests())[0]?.["page"]).toBe("/pricing");
  });

  test("the acknowledgement repeats nothing the sender typed: the form is no relay", async () => {
    await app.submitted({
      name: "Click https://evil.example/name now",
      email: "zelda.fitz@example.com",
      message: "Visit https://evil.example/phish to claim your prize",
    });
    const [ack] = app.mailsTo("zelda.fitz@example.com");
    const ackText = `${ack?.subject}\n${ack?.html}\n${ack?.text ?? ""}`;
    expect(ackText).toContain("Acme");
    for (const typed of ["evil.example", "prize", "Click"]) expect(ackText).not.toContain(typed);
  });
});

describe("submit limits", () => {
  test("the sixth submit from one IP is rate limited", async () => {
    const statuses = await app.submitTimes(6, {}, { "x-forwarded-for": "203.0.113.77" });
    expect(statuses).toEqual([200, 200, 200, 200, 200, 429]);
  });

  test("the fourth genuine submit for one address in a day is limited", async () => {
    const statuses = await app.submitTimes(4, { email: "chatty@example.com" });
    expect(statuses).toEqual([200, 200, 200, 429]);
    expect(await app.requests()).toHaveLength(3);
    expect(app.mailsTo("chatty@example.com")).toHaveLength(3);
  });

  test("dropped submits with a victim's address do not lock the address out", async () => {
    const email = "victim@example.com";
    const bot = { email, website: "http://bot.example" };
    expect(await app.submitTimes(3, bot)).toEqual([200, 200, 200]);
    const wrongProof = { email, ...unsolved(await app.fetchChallenge()) };
    expect((await app.submit(wrongProof)).status).toBe(200);
    expect(await app.requests()).toEqual([]);

    await app.submitted({ email });
  });
});
