import { LOGIN_LINK_SOURCE_PATTERN } from "@cosmicdrift/kumiko-framework/utils";
import * as z from "zod";

const EMAIL_PARAM = "email";
const SOURCE_PARAM = "src";
const MAX_EMAIL_LENGTH = 254;

export type LoginLinkPrefill = {
  readonly email: string | undefined;
  readonly source: string | undefined;
};

// Mail clients often leave "+" unencoded; the parser turns it into a space, which no address has.
function validEmailOrUndefined(raw: string | null): string | undefined {
  if (raw === null) return undefined;
  const candidate = raw.trim().replaceAll(" ", "+");
  return candidate.length <= MAX_EMAIL_LENGTH && z.email().safeParse(candidate).success
    ? candidate
    : undefined;
}

// The fragment never reaches a server, so it is the recommended place for the address; the query is
// the fallback for mail clients that drop fragments. Pure read: nothing is sent from here.
export function readLoginLinkPrefill(): LoginLinkPrefill {
  if (typeof window === "undefined") return { email: undefined, source: undefined };
  const { search, hash } = window.location;
  const query = new URLSearchParams(search);
  const fragment = new URLSearchParams(hash.startsWith("#") ? hash.slice(1) : hash);
  const source = query.get(SOURCE_PARAM);
  return {
    email:
      validEmailOrUndefined(fragment.get(EMAIL_PARAM)) ??
      validEmailOrUndefined(query.get(EMAIL_PARAM)),
    source: source !== null && LOGIN_LINK_SOURCE_PATTERN.test(source) ? source : undefined,
  };
}
