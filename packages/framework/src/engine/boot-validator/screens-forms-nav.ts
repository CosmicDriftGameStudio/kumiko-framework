import type {
  ActionFormRedirect,
  ActionFormScreenDefinition,
  ActionFormSuccessLink,
  SecretMintScreenDefinition,
} from "../types/screen.ts";
import { bootRuleError } from "./boot-rule.ts";
import { SCREEN_ACTION_RULES } from "./screens-actions-rules.ts";
import { FORM_LAYOUT_RULES } from "./screens-forms-layout-rules.ts";
import type { ScreenValidationContext } from "./screens-kind-shared.ts";
import { type ScreenSite, validateScreenNavTarget } from "./screens-nav-targets.ts";
import { validateIdlessSuccessLink, validateRedirectTarget } from "./screens-redirect.ts";

function validateSuccessLink(
  ctx: ScreenValidationContext,
  site: ScreenSite<"actionForm" | "secretMint">,
  link: ActionFormSuccessLink,
  propertyPath: string,
): void {
  if (link.idFrom === undefined) {
    validateIdlessSuccessLink(ctx, site, link, propertyPath);
  } else {
    validateRedirectTarget(ctx, site, { ...link, idFrom: link.idFrom }, propertyPath);
  }
}

function redirectHasOnlyWith(redirect: string | ActionFormRedirect): boolean {
  return typeof redirect !== "string" && redirect.onlyWith !== undefined;
}

type InlineFormScreen = ActionFormScreenDefinition | SecretMintScreenDefinition;

export function validateInlineFormNavTargets(
  ctx: ScreenValidationContext,
  site: ScreenSite<"actionForm" | "secretMint">,
  screen: InlineFormScreen,
): void {
  if (screen.redirect !== undefined) {
    validateRedirectTarget(ctx, site, screen.redirect);
  }
  const redirectAlwaysLeaves =
    screen.redirect !== undefined && !redirectHasOnlyWith(screen.redirect);
  if (screen.type === "actionForm") {
    validateActionFormSuccessTargets(ctx, site, screen, redirectAlwaysLeaves);
  }
  // Same rule as redirect — `false` (no Cancel button) needs no validation.
  if (typeof screen.cancelTarget === "string") {
    validateScreenNavTarget(ctx, site, "cancelTarget", screen.cancelTarget);
  }
}

function validateActionFormSuccessTargets(
  ctx: ScreenValidationContext,
  site: ScreenSite<"actionForm" | "secretMint">,
  screen: ActionFormScreenDefinition,
  redirectAlwaysLeaves: boolean,
): void {
  validateSuccessContentIsReachable(site, screen, redirectAlwaysLeaves);
  if (screen.formLink !== undefined) {
    validateSuccessLink(ctx, site, screen.formLink, "formLink");
  }
  screen.successLinks?.forEach((link, index) => {
    validateSuccessLink(ctx, site, link, `successLinks[${index}]`);
  });
  const bannerAction = screen.preview?.bannerAction;
  if (bannerAction !== undefined) {
    validateSuccessLink(ctx, site, bannerAction, "preview.bannerAction");
  }
  // skip: no success list declared
  if (screen.successItems === undefined) return;
  if (redirectAlwaysLeaves) rejectSuccessItemsWithRedirect(site);
  const { link } = screen.successItems;
  if (link !== undefined) validateSuccessLink(ctx, site, link, "successItems.link");
}

function validateSuccessContentIsReachable(
  site: ScreenSite,
  screen: ActionFormScreenDefinition,
  redirectAlwaysLeaves: boolean,
): void {
  // skip: the screen can stay open, so success content is shown
  if (!redirectAlwaysLeaves) return;
  const { where } = site;
  if (screen.successFacts !== undefined) {
    throw bootRuleError(FORM_LAYOUT_RULES.successFactsWithRedirect, {
      message:
        `${where} sets both redirect and successFacts — ` +
        `redirect leaves the screen, successFacts are shown on it. Use one of them, or set redirect.onlyWith so the screen stays when the payload field is missing.`,
    });
  }
  if (screen.successLinks !== undefined) {
    throw bootRuleError(FORM_LAYOUT_RULES.successLinksWithRedirect, {
      message:
        `${where} sets both redirect and successLinks — ` +
        `redirect leaves the screen, successLinks keep it open. Use one of them, or set redirect.onlyWith so the screen stays when the payload field is missing.`,
    });
  }
}

function rejectSuccessItemsWithRedirect(site: ScreenSite): never {
  throw bootRuleError(SCREEN_ACTION_RULES.actionFormSuccessItemsRedirect, {
    message:
      `${site.where} sets both redirect and successItems — ` +
      `redirect leaves the screen, successItems are shown on it. Use one of them, or set redirect.onlyWith so the screen stays when the payload field is missing.`,
  });
}
