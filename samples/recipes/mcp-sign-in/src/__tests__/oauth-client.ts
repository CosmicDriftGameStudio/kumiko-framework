// The client side of the sign-in, as Claude and the user's browser would do it over HTTP.

import { expect } from "bun:test";
import type { SessionUser } from "@cosmicdrift/kumiko-framework/engine";
import { OAUTH_PATHS, OauthHandlers } from "@cosmicdrift/kumiko-oauth-server";
import type { TestStack } from "@cosmicdrift/kumiko-testing/stack";

export const ISSUER = "https://app.example.test";
export const CLIENT_ID = "https://claude.example.test/client.json";
export const CALLBACK = "https://claude.ai/api/mcp/auth_callback";
const VERIFIER = "v".repeat(43);
const CHALLENGE = new Bun.CryptoHasher("sha256").update(VERIFIER).digest("base64url");

export function oauthClient(getStack: () => TestStack) {
  function postForm(path: string, fields: Record<string, string>) {
    return getStack().app.request(path, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams(fields).toString(),
    });
  }

  function mcp(method: string, token?: string, params?: object) {
    return getStack().app.request("/api/mcp", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        ...(token !== undefined && { authorization: `Bearer ${token}` }),
      },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
    });
  }

  async function listOrders(token: string): Promise<string> {
    const response = await mcp("tools/call", token, { name: "list_order", arguments: {} });
    const answer: { result: { content: { text: string }[] } } = await response.json();
    return answer.result.content[0]?.text ?? "";
  }

  /** What the browser does: open the authorize URL, land on the consent page, approve there. */
  async function approve(user: SessionUser): Promise<string> {
    const authorizeQuery = new URLSearchParams({
      response_type: "code",
      client_id: CLIENT_ID,
      redirect_uri: CALLBACK,
      code_challenge: CHALLENGE,
      code_challenge_method: "S256",
      scope: "orders:read offline_access",
      state: "state-1",
    });
    const authorize = await getStack().app.request(`${OAUTH_PATHS.authorize}?${authorizeQuery}`);
    expect(authorize.status).toBe(302);
    const consentPage = new URL(authorize.headers.get("location") ?? "");
    expect(`${consentPage.origin}${consentPage.pathname}`).toBe(`${ISSUER}/consent`);

    const asked = consentPage.searchParams;
    const consent = await getStack().http.writeOk<{ redirectTo: string }>(
      OauthHandlers.consentGrant,
      {
        responseType: asked.get("response_type"),
        clientId: asked.get("client_id"),
        redirectUri: asked.get("redirect_uri"),
        codeChallenge: asked.get("code_challenge"),
        codeChallengeMethod: asked.get("code_challenge_method"),
        scope: asked.get("scope"),
        state: asked.get("state"),
        shownUserId: user.id,
        shownTenantId: user.tenantId,
      },
      user,
    );
    return new URL(consent.redirectTo).searchParams.get("code") ?? "";
  }

  function exchange(code: string, verifier = VERIFIER) {
    return postForm(OAUTH_PATHS.token, {
      grant_type: "authorization_code",
      code,
      code_verifier: verifier,
      client_id: CLIENT_ID,
      redirect_uri: CALLBACK,
    });
  }

  async function connect(
    user: SessionUser,
  ): Promise<{ access_token: string; refresh_token: string }> {
    const response = await exchange(await approve(user));
    expect(response.status).toBe(200);
    return response.json();
  }

  return { postForm, mcp, listOrders, approve, exchange, connect };
}
