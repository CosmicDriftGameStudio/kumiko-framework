import { describe, expect, test } from "bun:test";
import { tenantInvitationEntity } from "../invitation-table.ts";

describe("tenant invitation retention", () => {
  test("rows are deleted 12 months after their last status change", () => {
    expect(tenantInvitationEntity.retention).toEqual({
      keepFor: "12m",
      strategy: "hardDelete",
      reference: "updatedAt",
    });
  });
});
