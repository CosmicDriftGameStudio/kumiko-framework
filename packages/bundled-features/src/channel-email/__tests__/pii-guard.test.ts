import { afterEach, describe, expect, test } from "bun:test";
import { guardEmailMessage, withPiiCiphertextGuard } from "../pii-guard.ts";
import { createInMemoryTransport, type EmailMessage } from "../types.ts";

const CIPHERTEXT = "kumiko-pii:v1:user:6b2f4a0e-1c9d-4f3a-9d2e-00000000000a:8e2Rkjj+ww==";
const originalNodeEnv = process.env["NODE_ENV"];

afterEach(() => {
  if (originalNodeEnv === undefined) delete process.env["NODE_ENV"];
  else process.env["NODE_ENV"] = originalNodeEnv;
});

describe("guardEmailMessage", () => {
  test("clean message passes through untouched", () => {
    const msg = { to: "marc@example.com", subject: "Hi", html: "<p>Hi</p>" };
    expect(guardEmailMessage(msg)).toBe(msg);
  });

  test("ciphertext recipient is always refused — even in production", () => {
    process.env["NODE_ENV"] = "production";
    expect(() => guardEmailMessage({ to: CIPHERTEXT, subject: "Hi", html: "x" })).toThrow(
      /recipient address is a PII ciphertext/,
    );
  });

  test("a ciphertext attachment file name or cid is refused", () => {
    const file = { fileRefId: "id", content: new Uint8Array([1]) };
    const refuse = (attachment: NonNullable<EmailMessage["attachments"]>[number]) =>
      expect(() =>
        guardEmailMessage({
          to: "marc@example.com",
          subject: "Hi",
          html: "x",
          attachments: [attachment],
        }),
      ).toThrow(/attachment file name is a PII ciphertext/);

    refuse({ ...file, kind: "file", fileName: CIPHERTEXT, contentType: "text/plain" });
    refuse({
      ...file,
      kind: "inline",
      cid: CIPHERTEXT,
      fileName: "a.png",
      contentType: "image/png",
    });
  });

  test("ciphertext in body fails loud outside production", () => {
    expect(() =>
      guardEmailMessage({ to: "marc@example.com", subject: "Hi", html: `<p>${CIPHERTEXT}</p>` }),
    ).toThrow(/subject\/body contains a PII ciphertext/);
  });

  test("production redacts body/subject instead of throwing", () => {
    process.env["NODE_ENV"] = "production";
    const out = guardEmailMessage({
      to: "marc@example.com",
      subject: `Re: ${CIPHERTEXT}`,
      html: `<p>${CIPHERTEXT}</p>`,
    });
    expect(out.subject).toBe("Re: [pii-redacted]");
    expect(out.html).toBe("<p>[pii-redacted]</p>");
  });

  test("ciphertext in the text part fails loud outside production", () => {
    expect(() =>
      guardEmailMessage({
        to: "marc@example.com",
        subject: "Hi",
        html: "<p>Hi</p>",
        text: `Hi ${CIPHERTEXT}`,
      }),
    ).toThrow(/subject\/body contains a PII ciphertext/);
  });

  test("production redacts the text part as well", () => {
    process.env["NODE_ENV"] = "production";
    const out = guardEmailMessage({
      to: "marc@example.com",
      subject: "Hi",
      html: `<p>${CIPHERTEXT}</p>`,
      text: `Hi ${CIPHERTEXT}`,
    });
    expect(out.text).toBe("Hi [pii-redacted]");
  });
  test.each([
    ["From", { from: CIPHERTEXT }, /from address is a PII ciphertext/],
    ["From-Name", { fromName: CIPHERTEXT }, /from name is a PII ciphertext/],
    [
      "a custom header",
      { headers: { "In-Reply-To": CIPHERTEXT } },
      /header "In-Reply-To" is a PII ciphertext/,
    ],
    ["Reply-To", { replyTo: CIPHERTEXT }, /reply-to address is a PII ciphertext/],
  ])("ciphertext in %s is refused", (_, envelope, error) => {
    expect(() =>
      guardEmailMessage({ to: "ok@example.com", ...envelope, subject: "Hi", html: "x" }),
    ).toThrow(error);
  });

  test("clean message with an envelope passes through untouched", () => {
    const msg = {
      to: "ok@example.com",
      from: "verwaltung@haus.de",
      replyTo: "verwaltung@haus.de",
      headers: { "In-Reply-To": "<abc@mail>" },
      subject: "Hi",
      html: "<p>Hi</p>",
    };
    expect(guardEmailMessage(msg)).toBe(msg);
  });
});

describe("withPiiCiphertextGuard", () => {
  test("wrapped transport refuses a ciphertext recipient before sending", async () => {
    const inner = createInMemoryTransport();
    const guarded = withPiiCiphertextGuard(inner);
    await expect(guarded.send({ to: CIPHERTEXT, subject: "x", html: "y" })).rejects.toThrow(
      /recipient address is a PII ciphertext/,
    );
    expect(inner.sent).toHaveLength(0);

    await guarded.send({ to: "ok@example.com", subject: "x", html: "y" });
    expect(inner.sent).toHaveLength(1);
  });
});
