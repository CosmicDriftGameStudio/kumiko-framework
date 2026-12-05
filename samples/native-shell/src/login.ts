import { interpretLoginReply, type LoginOutcome } from "./login-logic.ts";
import { setSession } from "./session.ts";

export async function signIn(
  serverUrl: string,
  email: string,
  password: string,
): Promise<LoginOutcome> {
  try {
    const send = globalThis.fetch;
    const response = await send(`${serverUrl}/api/auth/login`, {
      method: "POST",
      // The login answer sets cookies; the server refuses cookie and bearer token together.
      credentials: "omit",
      headers: { "content-type": "application/json", accept: "application/json" },
      body: JSON.stringify({ email: email.trim(), password }),
    });
    const body: unknown = await response.json().catch(() => null);
    const outcome = interpretLoginReply(response.status, body);
    if (outcome.kind === "signed-in") setSession(outcome.session);
    return outcome;
  } catch {
    return { kind: "unexpected" };
  }
}
