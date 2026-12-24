import { describe, expect, spyOn, test } from "bun:test";
import { createDbConnection } from "@cosmicdrift/kumiko-framework/db";
import { testTenantId } from "@cosmicdrift/kumiko-framework/seeding";
import { purgeInboundMessages } from "../purge-messages.ts";

describe("purgeInboundMessages", () => {
  test("a failed delete logs mail id and error kind, never the storage key", async () => {
    // Nothing listens there: with only failed rows the database must stay untouched.
    const connection = createDbConnection({ url: "postgres://127.0.0.1:1/unused" });
    const warn = spyOn(console, "warn").mockImplementation(() => {});
    try {
      const result = await purgeInboundMessages({
        db: connection.db,
        tenantId: testTenantId(1),
        rows: [{ id: "mail-1", bodyRef: null }],
        archive: async () => {},
        deleteAttachments: async () => {
          throw new Error("cannot delete tenant/secret-storage-key.pdf");
        },
      });
      expect(result).toMatchObject({ failedIds: ["mail-1"], purgedIds: [] });
      expect(warn.mock.calls).toEqual([
        ["[inbound-mail-foundation] message purge failed", { messageId: "mail-1", error: "Error" }],
      ]);
    } finally {
      warn.mockRestore();
      await connection.close();
    }
  });
});
