import type { NativeAppUser } from "./native-session.ts";

export type AccountSummary = {
  readonly title: string;
  /** The email beneath a name; absent when the email already is the title. */
  readonly subtitle: string | undefined;
  readonly initials: string;
};

const NAME_SEPARATORS = /[\s._-]+/;
const NO_INITIALS = "?";

function initialsOf(source: string): string {
  const words = source.split(NAME_SEPARATORS).filter((word) => word !== "");
  const first = words[0];
  const last = words.at(-1);
  if (first === undefined || last === undefined) return NO_INITIALS;
  const letters = words.length === 1 ? [...first].slice(0, 2) : [first.at(0), last.at(0)];
  return letters.join("").toLocaleUpperCase();
}

export function accountSummaryOf(user: NativeAppUser, fallbackTitle: string): AccountSummary {
  const { displayName, email } = user;
  const title = displayName ?? email ?? fallbackTitle;
  const initialsSource = displayName ?? email?.split("@")[0] ?? "";
  return {
    title,
    subtitle: displayName === undefined ? undefined : email,
    initials: initialsOf(initialsSource),
  };
}
