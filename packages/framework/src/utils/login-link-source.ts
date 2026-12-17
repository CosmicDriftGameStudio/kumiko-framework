export const LOGIN_LINK_SOURCE_QUERY_PARAM = "src";

export const LOGIN_LINK_SOURCE_PATTERN = /^[A-Za-z0-9._-]{1,64}$/;

export function isLoginLinkSource(candidate: unknown): candidate is string {
  return typeof candidate === "string" && LOGIN_LINK_SOURCE_PATTERN.test(candidate);
}
