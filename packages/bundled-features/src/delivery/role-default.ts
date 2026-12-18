import { strongerMode } from "@cosmicdrift/kumiko-types/notification-settings";
import type { NotificationPolicyRow } from "./db/queries/policies.ts";

const hasNoRole = (row: NotificationPolicyRow): boolean =>
  row.role === undefined || row.role === "";

// The result carries no role: it already is the default that applies to the person.
// The one place that decides which default a person gets. A role default replaces the default for
// all; with several matching roles the stronger mode wins and one locked role locks the result. A
// locked default for all stays a floor that a role default cannot go below.
export function resolveDefaultForRoles(
  policies: readonly NotificationPolicyRow[],
  category: string,
  channel: string,
  roles: readonly string[],
): NotificationPolicyRow | undefined {
  const ofTopic = policies.filter((row) => row.category === category && row.channel === channel);
  const forAll = ofTopic.find(hasNoRole);
  const forRoles = ofTopic.filter((row) => !hasNoRole(row) && roles.includes(row.role ?? ""));
  const [first, ...rest] = forRoles;
  if (first === undefined) return forAll;
  let mode = first.mode;
  for (const row of rest) mode = strongerMode(mode, row.mode);
  // The person who set the lock stands for the result; without a lock, the one who set the mode.
  if (forAll?.locked === true) {
    return {
      ...first,
      role: "",
      mode: strongerMode(forAll.mode, mode),
      locked: true,
      setByUserId: forAll.setByUserId,
    };
  }
  const lockingRow = forRoles.find((row) => row.locked);
  const decidingRow = lockingRow ?? forRoles.find((row) => row.mode === mode) ?? first;
  return {
    ...first,
    role: "",
    mode,
    locked: lockingRow !== undefined,
    setByUserId: decidingRow.setByUserId,
  };
}

// The rows one person sees: for every category and channel the default that applies to their roles.
export function resolvePoliciesForRoles(
  policies: readonly NotificationPolicyRow[],
  roles: readonly string[],
): readonly NotificationPolicyRow[] {
  const topics = new Map(policies.map((row) => [`${row.category}\u0000${row.channel}`, row]));
  return [...topics.values()].flatMap((row) => {
    const resolved = resolveDefaultForRoles(policies, row.category, row.channel, roles);
    return resolved === undefined ? [] : [resolved];
  });
}
