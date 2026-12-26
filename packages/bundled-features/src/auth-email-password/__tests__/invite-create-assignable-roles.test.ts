import { describe, expect, test } from "bun:test";
import {
  createInviteCreateHandler,
  nameWithoutAutolinks,
} from "../handlers/invite-create.write.ts";

const APP_URL = "https://app.example/accept-invite";

describe("invite-create additionalAssignableRoles", () => {
  test("rejects framework-ranked roles at construction", () => {
    for (const role of ["User", "Editor", "Admin", "TenantAdmin", "SystemAdmin"]) {
      expect(() =>
        createInviteCreateHandler({ appUrl: APP_URL, additionalAssignableRoles: [role] }),
      ).toThrow(/framework-ranked/);
    }
  });

  test("accepts app-defined roles", () => {
    expect(() =>
      createInviteCreateHandler({
        appUrl: APP_URL,
        additionalAssignableRoles: ["Billing", "Reviewer"],
      }),
    ).not.toThrow();
  });
});

describe("names in the invitation mail", () => {
  test("a domain, link or address inside a name is broken up for the mail program", () => {
    for (const name of ["Locked, see evil.example", "https://evil.example/x", "me@evil.example"]) {
      const shown = nameWithoutAutolinks(name);
      expect(shown).not.toMatch(/evil\.example|:\/\/|@evil/);
      expect(shown.replaceAll("\u200b", "")).toBe(name);
    }
  });

  test("an ordinary name stays as it is", () => {
    expect(nameWithoutAutolinks("Dr. Lea Hoffmann")).toBe("Dr. Lea Hoffmann");
  });
});
