import { describe, expect, test } from "bun:test";
import { requestFromSearch } from "../consent-request.ts";

describe("requestFromSearch", () => {
  test("maps the client's snake_case query to the handler payload", () => {
    expect(
      requestFromSearch({
        response_type: "code",
        client_id: "https://c.example/client.json",
        redirect_uri: "https://claude.ai/api/mcp/auth_callback",
        code_challenge: "abc",
        code_challenge_method: "S256",
        scope: "tokens:read",
        state: "s",
      }),
    ).toEqual({
      responseType: "code",
      clientId: "https://c.example/client.json",
      redirectUri: "https://claude.ai/api/mcp/auth_callback",
      codeChallenge: "abc",
      codeChallengeMethod: "S256",
      scope: "tokens:read",
      state: "s",
    });
  });

  test("leaves optional fields out and defaults the required ones to empty", () => {
    expect(requestFromSearch({})).toEqual({ responseType: "", clientId: "", redirectUri: "" });
  });
});
