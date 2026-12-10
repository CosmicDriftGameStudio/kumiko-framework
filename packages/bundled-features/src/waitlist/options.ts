import type { HandlerContext, TenantId } from "@cosmicdrift/kumiko-framework/engine";
import type {
  PayloadRateLimitOption,
  RateLimitDeclaration,
  RateLimitOption,
} from "@cosmicdrift/kumiko-types/handlers";

import type { WaitlistRetention } from "./entity.ts";

export type WaitlistInviteOptions =
  | {
      /** Each invited entry gets its own tenant, named after company or name. */
      readonly mode: "own-tenant";
      /** Membership role in the new tenant. Default "TenantAdmin". */
      readonly role?: string;
    }
  | {
      /** Every invited entry joins one existing tenant. */
      readonly mode: "shared-tenant";
      readonly tenantId: TenantId;
      readonly role: string;
    };

export type WaitlistOptions = {
  /** Address for an admin notification mail on each new entry. Null, an empty
   *  string or an absent option sends none. Best effort, never fails the submit,
   *  also when the resolver throws or rejects. `ctx.systemDb` is bound to a savepoint, so a
   *  failing statement through it is rolled back without aborting the submit transaction. */
  readonly notifyRecipient?: (ctx: HandlerContext) => string | null | Promise<string | null>;
  /** Language of the admin notice mail (en, de or es; anything else falls back to en).
   *  Not taken from the request: a submit comes from the entrant, not the operator. */
  readonly adminLocale?: string;
  /** Default `{ mode: "own-tenant", role: "TenantAdmin" }`. */
  readonly invite?: WaitlistInviteOptions;
  /** Default: 5 submits per IP per 10 minutes. Pass `{ disabled: true, reason }`
   *  to turn the per-IP limit off (e.g. when a CDN already throttles the route). */
  readonly rateLimit?: RateLimitDeclaration;
  /** Default: 3 submits per email address per day, across all IPs. Stops a botnet
   *  from flooding one address with confirmation mails. Pass `[]` to disable. */
  readonly emailRateLimits?: readonly PayloadRateLimitOption[];
  /** Marks an invited entry `provisioned` and records the tenant when its email
   *  becomes the first TenantAdmin member of a tenant (open signup after an
   *  invite, or accepting an own-tenant invite). Default false. */
  readonly linkOnSignup?: boolean;
  /** Mounts the SystemAdmin-only `export` and `purge` handlers for handing over
   *  and erasing the whole list. Default true; pass false to leave them out. */
  readonly exportPurge?: boolean;
  /** Deletes entries older than `keepFor` (from creation, any status) through the data-retention
   *  cleanup job, which forgets each row and shreds its key; the app must mount the data-retention
   *  feature.
   *  Default "12m"; without the data-retention feature entries stay until purged or erased by hand. */
  readonly retention?: WaitlistRetention;
  /** Shown in the confirmation mail; omitted when unset. */
  readonly appName?: string;
};

export const DEFAULT_SUBMIT_RATE_LIMIT: RateLimitOption = {
  per: "ip+handler",
  limit: 5,
  windowSeconds: 10 * 60,
};

export const DEFAULT_SUBMIT_EMAIL_RATE_LIMITS: readonly PayloadRateLimitOption[] = [
  { per: { payloadField: "email" }, limit: 3, windowSeconds: 24 * 60 * 60, normalize: "email" },
];
