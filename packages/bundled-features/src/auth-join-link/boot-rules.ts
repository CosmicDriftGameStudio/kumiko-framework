import type { BootRuleTable } from "@cosmicdrift/kumiko-framework/engine";

export const AUTH_JOIN_LINK_BOOT_RULES = {
  inviteNotMounted: {
    id: "auth-join-link/invite-not-mounted",
    summary: "The open invite link comes with the invite option of auth-email-password.",
    fix: "Pass invite: { appUrl } to createAuthEmailPasswordFeature: letting someone in mails an ordinary invitation.",
  },
} as const satisfies BootRuleTable;
