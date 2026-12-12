export const LIFECYCLE_MAILS_FEATURE = "lifecycle-mails";
export const LIFECYCLE_MAIL_STATE_ENTITY = "lifecycle-mail-step";

export const LifecycleMailsJobs = {
  sendDue: `${LIFECYCLE_MAILS_FEATURE}:job:send-due-lifecycle-mails`,
} as const;

export const LIFECYCLE_MAIL_STEP_STATUSES = ["sent", "skipped"] as const;
export type LifecycleMailStepStatus = (typeof LIFECYCLE_MAIL_STEP_STATUSES)[number];

export const DEFAULT_LIFECYCLE_OWNER_ROLES = ["TenantAdmin", "Admin"] as const;

// The series is a mail series; other channels would settle steps the owner never saw in the inbox.
export const EMAIL_CHANNEL = "email";
