// Account and plan name of a contract, for the termination receipt and the revoke page. Both
// only reach the account holder: the mail goes to their address, the page needs their token.

import type { HandlerContext } from "@cosmicdrift/kumiko-framework/engine";
import { createI18n } from "@cosmicdrift/kumiko-framework/i18n";
import * as z from "zod";
import type { ResolvedBillingFoundationOptions } from "../types.ts";
import type { ConsentLocale } from "./consent-text.ts";
import { translatedOrUndefined } from "./issue-confirmation.ts";

export type ContractSummary = {
  readonly accountName?: string;
  readonly planName?: string;
};

const tenantRowSchema = z.object({ name: z.string().min(1) });

export async function contractSummaryOf(
  ctx: Pick<HandlerContext, "registry" | "obs">,
  options: ResolvedBillingFoundationOptions,
  contract: {
    readonly tenant: Promise<unknown>;
    readonly tier: string | null;
    readonly locale: ConsentLocale;
  },
): Promise<ContractSummary> {
  // The names are a courtesy: failing to read them must not lose the declaration or its receipt.
  const tenant = tenantRowSchema.safeParse(
    await contract.tenant.catch((error: unknown) => {
      ctx.obs.log?.warn(
        `[billing-foundation:contract-summary] account name not readable: ${error instanceof Error ? error.message : String(error)}`,
      );
      return null;
    }),
  );
  const planKey =
    contract.tier !== null && options.catalog
      ? options.catalog.tierLabelKey(contract.tier)
      : undefined;
  const planName =
    planKey === undefined
      ? undefined
      : (translatedOrUndefined(
          createI18n(ctx.registry, { defaultLocale: "en" }).t(planKey, contract.locale),
          planKey,
        ) ??
        contract.tier ??
        undefined);
  return {
    ...(tenant.success && { accountName: tenant.data.name }),
    ...(planName !== undefined && { planName }),
  };
}
