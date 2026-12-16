import type { JobContext } from "@cosmicdrift/kumiko-framework/engine";

export type LifecycleMailStepDefinition = {
  /** Stable id; renaming it re-sends the step to tenants that already got it. */
  readonly id: string;
  /** Tenant age in days from which the step is due. */
  readonly afterDays: number;
  /** Qualified notification type the app registered. Marketing types carry requiresOptIn. */
  readonly notificationType: string;
};

/**
 * One mail to the owners of every active tenant that existed at `sendFrom`, e.g. a new sub-processor.
 * A tenant in another lifecycle status during the whole window never gets it.
 */
export type LifecycleAnnouncementDefinition = {
  /** Stable id; renaming it re-sends the announcement. */
  readonly id: string;
  /** ISO instant or date. Tenants created from then on signed up under the new terms and get nothing. */
  readonly sendFrom: string;
  /**
   * ISO instant or date; nothing goes out from then on. A failed mail is retried until then, so with
   * a notice period keep the window short and let the change take effect at sendUntil plus that period.
   */
  readonly sendUntil: string;
  /** Qualified notification type the app registered; it must not carry requiresOptIn. */
  readonly notificationType: string;
};

export type LifecycleMailsOptions = {
  readonly steps: readonly LifecycleMailStepDefinition[];
  /**
   * Contract and service notices every customer must get: sent with critical priority, so a
   * preference or an unsubscribe does not hold them back. stopWhen and startDate do not apply.
   */
  readonly announcements?: readonly LifecycleAnnouncementDefinition[];
  /** True for tenants that need no more mails, for example once they pay. */
  readonly stopWhen?: (ctx: JobContext) => Promise<boolean>;
  /** ISO instant or date: tenants created before it never get a step. */
  readonly startDate: string;
  /** Roles whose members receive the mails; defaults to TenantAdmin and Admin. */
  readonly ownerRoles?: readonly string[];
  /**
   * Extra notify data per tenant, e.g. links or a replyTo. Called once per tenant and run, only
   * when a mail is due; the framework fields app and tenant win over equally named keys.
   */
  readonly data?: (ctx: JobContext) => Promise<Readonly<Record<string, unknown>>>;
  /** Passed to the templates as data.app. */
  readonly appName?: string;
};
