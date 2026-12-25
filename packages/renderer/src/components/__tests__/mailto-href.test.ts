import { describe, expect, test } from "bun:test";
import { buildMailto } from "../mailto-href.ts";

describe("buildMailto", () => {
  test("encodes subject and body, line breaks as CRLF", () => {
    expect(buildMailto("a@example.org", "Task & date", "one\ntwo")).toEqual({
      href: "mailto:a@example.org?subject=Task%20%26%20date&body=one%0D%0Atwo",
      bodyIncluded: true,
    });
  });

  test("neither subject nor address can add a header", () => {
    const mail = buildMailto("a@example.org", "Hi\r\nBcc: b@example.org", "x");
    expect(mail?.href).not.toContain("%0D%0ABcc");
    for (const address of ["a@example.org?bcc=b@example.org", "a@example.org,b@example.org", ""]) {
      expect(buildMailto(address, "s", "b")).toBeUndefined();
    }
  });

  test("leaves a body out that would break the link length limit", () => {
    const mail = buildMailto("a@example.org", "s", "x".repeat(2000));
    expect(mail).toEqual({ href: "mailto:a@example.org?subject=s", bodyIncluded: false });
  });
});
