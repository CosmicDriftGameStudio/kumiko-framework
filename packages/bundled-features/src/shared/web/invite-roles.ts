// What a role lets the invited person do. The invite mail and the accept page share these words;
// app-defined roles have none and get no sentence.

export const INVITE_ROLE_EXPLANATIONS_EN = {
  Admin: "In this role you can change everything, including who has access.",
  TenantAdmin: "In this role you can change everything, including who has access.",
  Editor: "In this role you can create and change content, but not manage who has access.",
  User: "In this role you can take part, but not manage who has access.",
  Member: "In this role you can take part, but not manage who has access.",
} as const;

export type ExplainedInviteRole = keyof typeof INVITE_ROLE_EXPLANATIONS_EN;

export function isExplainedInviteRole(role: string): role is ExplainedInviteRole {
  return Object.hasOwn(INVITE_ROLE_EXPLANATIONS_EN, role);
}

/** The label key the member list uses, so a role reads the same everywhere. */
export function inviteRoleNameKey(role: string): string {
  return `tenant:entity:__action-form__:field:role:option:${role}`;
}

export type InviteSender = {
  readonly inviterName?: string | undefined;
  readonly companyName?: string | undefined;
};

/** Which invite sentence reads correctly with the names that are known. */
export function inviteIntroPart({
  inviterName,
  companyName,
}: InviteSender): "intro" | "introInviter" | "introCompany" | "introBoth" {
  if (inviterName && companyName) return "introBoth";
  if (inviterName) return "introInviter";
  return companyName ? "introCompany" : "intro";
}
