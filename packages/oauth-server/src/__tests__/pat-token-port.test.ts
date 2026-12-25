import { describe, expect, test } from "bun:test";
import { PatErrors } from "@cosmicdrift/kumiko-bundled-features/personal-access-tokens";
import type { HandlerContext } from "@cosmicdrift/kumiko-framework/engine";
import { FeatureDisabledError, InternalError } from "@cosmicdrift/kumiko-framework/errors";
import type { ConnectionRefusal } from "../constants.ts";
import { createPatMcpTokenPort } from "../pat-token-port.ts";

type Failure = { code: string; message: string; httpStatus: number; details?: unknown };

// The port only reaches `ctx.dispatch.writeAs`; the cast stands in for the full handler context.
function ctxFailingWith(error: Failure): HandlerContext {
  return {
    dispatch: { writeAs: async () => ({ isSuccess: false, error }) },
  } as unknown as HandlerContext;
}

const GRANT = {
  tenantId: "tenant-1",
  userId: "user-1",
  scopes: ["tokens:read"],
  ttlSeconds: 60,
  label: "client",
};

describe("PAT token port failures", () => {
  test("revoke throws when the token feature fails", async () => {
    const port = createPatMcpTokenPort();
    const ctx = ctxFailingWith({ code: "boom", message: "db down", httpStatus: 500 });
    await expect(
      port.revoke(ctx, { tenantId: "tenant-1", userId: "user-1", tokenId: "t" }),
    ).rejects.toBeInstanceOf(InternalError);
  });

  test("issue throws on a server error", async () => {
    const port = createPatMcpTokenPort();
    const ctx = ctxFailingWith({ code: "boom", message: "db down", httpStatus: 500 });
    await expect(port.issue(ctx, GRANT)).rejects.toBeInstanceOf(InternalError);
  });

  test("issue answers null when the token feature refuses on its merits", async () => {
    const port = createPatMcpTokenPort();
    const ctx = ctxFailingWith({
      code: "refused",
      message: "token limit",
      httpStatus: 422,
      details: { reason: "token_limit" },
    });
    expect(await port.issue(ctx, GRANT)).toBeNull();
  });
});

const REF = { tenantId: "tenant-1", userId: "user-1", tokenId: "t" };

describe("PAT token port refusals", () => {
  test.each([PatErrors.tokenNotActive, PatErrors.notAMember])(
    "rekey answers null for %s, so the connection ends",
    async (reason) => {
      const port = createPatMcpTokenPort();
      const ctx = ctxFailingWith({
        code: "unprocessable",
        message: "refused",
        httpStatus: 422,
        details: { reason },
      });
      expect(await port.rekey(ctx, REF, 60)).toBeNull();
    },
  );

  test.each<[string, ConnectionRefusal]>([
    [PatErrors.kindNotAllowed, "mcp_off"],
    [PatErrors.mcpNotEnabled, "mcp_off"],
    [PatErrors.notAMember, "not_a_member"],
    [PatErrors.mcpTokenLimitReached, "connection_limit"],
  ])("canIssue turns %s into %s", async (reason, refusal) => {
    const port = createPatMcpTokenPort();
    const ctx = {
      dispatch: { queryAs: async () => ({ ok: false, reason }) },
    } as unknown as HandlerContext;
    expect(await port.canIssue(ctx, REF)).toBe(refusal);
  });
});

describe("PAT token port with the token feature off for the tenant", () => {
  const throwing = (error: Error) =>
    ({
      dispatch: {
        queryAs: async () => {
          throw error;
        },
      },
    }) as unknown as HandlerContext;
  const off = throwing(new FeatureDisabledError("personal-access-tokens", "system-query"));
  const listed = { tenantId: "tenant-1", userId: "user-1", tokenIds: ["t1", "t2"] };

  test("canIssue refuses as MCP off and unrevokedIds keeps every connection listed", async () => {
    const port = createPatMcpTokenPort();
    expect(await port.canIssue(off, REF)).toBe("mcp_off");
    expect(await port.unrevokedIds(off, listed)).toEqual(new Set(["t1", "t2"]));
  });

  test("findByRawToken knows no token, so revocation still answers 200", async () => {
    const port = createPatMcpTokenPort();
    expect(await port.findByRawToken(off, "tenant-1", "kmcp_unknown")).toBeNull();
  });

  test("any other error is passed on", async () => {
    const port = createPatMcpTokenPort();
    const broken = throwing(new Error("db down"));
    await expect(port.canIssue(broken, REF)).rejects.toThrow("db down");
    await expect(port.unrevokedIds(broken, listed)).rejects.toThrow("db down");
    await expect(port.findByRawToken(broken, "tenant-1", "kmcp_x")).rejects.toThrow("db down");
  });
});
