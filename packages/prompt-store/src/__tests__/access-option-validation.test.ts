import { describe, expect, test } from "bun:test";
import { createPromptStoreFeature } from "../feature.ts";

describe("createPromptStoreFeature access option", () => {
  test("rejects a rule with a role outside TenantAdmin/SystemAdmin", () => {
    expect(() => createPromptStoreFeature({ access: { roles: ["PromptEditor"] } })).toThrow(
      /\[prompt-store\] access/,
    );
  });

  test("rejects a rule mixing an admin role with a foreign role", () => {
    expect(() =>
      createPromptStoreFeature({ access: { roles: ["TenantAdmin", "PromptEditor"] } }),
    ).toThrow(/\[prompt-store\] access/);
  });

  test("rejects an openToAll rule", () => {
    expect(() => createPromptStoreFeature({ access: { openToAll: { reason: "test" } } })).toThrow(
      /\[prompt-store\] access/,
    );
  });

  test("rejects an empty roles list", () => {
    expect(() => createPromptStoreFeature({ access: { roles: [] } })).toThrow(
      /\[prompt-store\] access/,
    );
  });

  test("rejects anySignedIn even with admin roles", () => {
    expect(() =>
      createPromptStoreFeature({ access: { roles: ["SystemAdmin"], anySignedIn: true } }),
    ).toThrow(/\[prompt-store\] access/);
  });

  test("accepts SystemAdmin only and the default", () => {
    expect(() => createPromptStoreFeature({ access: { roles: ["SystemAdmin"] } })).not.toThrow();
    expect(() => createPromptStoreFeature()).not.toThrow();
  });
});
