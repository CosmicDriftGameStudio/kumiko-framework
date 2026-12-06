import { describe, expect, test } from "bun:test";
import type { FetchLike } from "../../live/index.ts";
import { createBearerFetch } from "../server-access.ts";
import { revokeServerSession } from "../sign-out.ts";

describe("revokeServerSession", () => {
  test("posts /api/auth/logout with the bearer token", async () => {
    const seen: { url: string; init: RequestInit | undefined }[] = [];
    const base: FetchLike = async (url, init) => {
      seen.push({ url, init });
      return {} as Response;
    };

    await revokeServerSession({
      serverUrl: "http://srv",
      fetchWithToken: createBearerFetch(() => "t-1", base),
    });

    expect(seen[0]?.url).toBe("http://srv/api/auth/logout");
    expect(seen[0]?.init?.method).toBe("POST");
    expect(new Headers(seen[0]?.init?.headers).get("authorization")).toBe("Bearer t-1");
  });

  test("a failing call resolves instead of throwing", async () => {
    const offline: FetchLike = async () => {
      throw new Error("offline");
    };
    await expect(
      revokeServerSession({ serverUrl: "http://srv", fetchWithToken: offline }),
    ).resolves.toBeUndefined();
  });

  test("an error status resolves instead of throwing", async () => {
    const rejected: FetchLike = async () => ({ status: 401, ok: false }) as Response;
    await expect(
      revokeServerSession({ serverUrl: "http://srv", fetchWithToken: rejected }),
    ).resolves.toBeUndefined();
  });
});
