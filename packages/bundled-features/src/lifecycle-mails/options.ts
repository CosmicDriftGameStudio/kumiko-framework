import type { JobContext } from "@cosmicdrift/kumiko-framework/engine";

export type LifecycleMailStepDefinition = {
  /** Stable id; renaming it re-sends the step to tenants that already got it. */
  readonly id: string;
  /** Tenant age in days from which the step is due. */
  readonly afterDays: number;
  /** Qualified notification type the app registered. Marketing types carry requiresOptIn. */
  readonly notificationType: string;
};

export type LifecycleMailsOptions = {
  readonly steps: readonly LifecycleMailStepDefinition[];
  /** True for tenants that need no more mails, for example once they pay. */
  readonly stopWhen?: (ctx: JobContext) => Promise<boolean>;
  /** ISO instant or date: tenants created before it never get a step. */
  readonly startDate: string;
  /** Roles whose members receive the mails; defaults to TenantAdmin and Admin. */
  readonly ownerRoles?: readonly string[];
  /**
   * Extra notify data per tenant, e.g. links or a replyTo. Called once per tenant and run, only
   * when a step is due; the framework fields app and tenant win over equally named keys.
   */
  readonly data?: (ctx: JobContext) => Promise<Readonly<Record<string, unknown>>>;
  /** Passed to the templates as data.app. */
  readonly appName?: string;
};
