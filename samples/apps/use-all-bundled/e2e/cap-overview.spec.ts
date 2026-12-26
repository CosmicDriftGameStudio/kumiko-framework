// @runtime test
// Assert-E2E for cap-overview (Part B of the admin-shell nav rollout):
// SystemAdmin's tenant-cap-list (tier column + usage bar, search AND tier
// facet both narrow), row-click deep-link into platform-tenant-caps with a
// pre-selected tenant, and the TenantAdmin-facing my-caps dashboard
// resolving the same tenant's own numbers — with both the warn and danger
// tone states visible (seed.ts pushes usage past those thresholds). Mirrors
// mfa-login.spec.ts's real expect()-driven style — screenshots.spec.ts's
// runMatrix is for the docs media pipeline, not functional proof.
//
// The screenshots are visual evidence only: captureScreenshot writes them to
// $SCREENSHOT_DIR/e2e-cap-overview/ (a name no docs feature preview uses) and
// does nothing when SCREENSHOT_DIR is unset.

import {
  captureScreenshot,
  expect,
  boundaryGuardedTest as test,
} from "@cosmicdrift/kumiko-testing/e2e";
import { DEV_TENANT_ID } from "../src/app/auth-constants";
import { loginAsAdmin } from "./_helpers/login";

test("SystemAdmin: tenant-cap-list search narrows, row click deep-links with the tenant preselected", async ({
  page,
}) => {
  await loginAsAdmin(page);

  // Nav wiring from admin-shell's includeCapOverview:true (run-config.ts) —
  // proves the Part-A nav entry actually resolves to a real, clickable link
  // before falling back to direct navigation for the rest of the flow.
  await page.goto("/platform");
  const tenantCapsLink = page.getByRole("link", { name: "Plans & Caps" });
  await expect(tenantCapsLink).toBeVisible();
  await expect(tenantCapsLink).toHaveAttribute("href", /tenant-cap-list/);
  await tenantCapsLink.click();

  const table = page.getByTestId("render-list-table");
  await expect(table).toBeVisible();
  await expect(page.getByRole("columnheader", { name: "Tier" })).toBeVisible();
  await expect(page.getByRole("columnheader", { name: "Billing" })).toBeVisible();
  // Third cap column (listCaps in run-config.ts) — proves the tenant-cap-list
  // table isn't silently stuck at the first two caps.
  await expect(page.getByRole("columnheader", { name: "Seats" })).toBeVisible();
  await expect(page.getByTestId("cap-usage-bar").first()).toBeVisible();

  const devRow = page.getByRole("row", { name: /Dev Tenant/ });
  const betaRow = page.getByRole("row", { name: /Beta Tenant/ });
  await expect(devRow).toBeVisible();
  await expect(betaRow).toBeVisible();

  // Tier column actually shows a tier per tenant (seed.ts assigns distinct
  // tiers) — not the blank "—" a tenant with no assignment renders.
  await expect(devRow).toContainText("free");
  await expect(betaRow).toContainText("pro");

  // seed.ts pushes notes to 12/10 (danger), tags sits at the free-tier limit of
  // 4/5 (warn, >=80%) and seats at 2/5 (default). The cards carry no tone for
  // warn vs default, so the three tones are proven on the list's usage bars.
  const devBarFills = devRow.getByTestId("cap-usage-bar").locator("div");
  // Fourth bar: templates, whose limit only the operator list shows. apiCalls has none.
  await expect(devBarFills).toHaveCount(4);
  await expect(devBarFills.nth(0)).toHaveClass(/bg-status-critical/);
  await expect(devBarFills.nth(1)).toHaveClass(/bg-status-warn/);
  await expect(devBarFills.nth(2)).toHaveClass(/bg-primary/);

  await captureScreenshot(page, "e2e-cap-overview/tenant-cap-list");

  // Search narrows: "Beta" matches only the Beta Tenant row.
  await page.locator("#render-list-search").fill("Beta");
  await expect(betaRow).toBeVisible();
  await expect(devRow).not.toBeVisible();
  await expect(table.locator("tbody tr")).toHaveCount(1);

  // Reset search, then filter by the tier facet — same row-count-shrinks
  // proof as search, for the other filter axis the requirement calls out.
  await page.locator("#render-list-search").fill("");
  await expect(devRow).toBeVisible();
  await expect(betaRow).toBeVisible();

  await page.getByTestId("facet-tier").click();
  await page.getByTestId("facet-tier-free").click();
  await page.keyboard.press("Escape");
  await expect(devRow).toBeVisible();
  await expect(betaRow).not.toBeVisible();
  await expect(table.locator("tbody tr")).toHaveCount(1);

  await devRow.click();

  await expect(page).toHaveURL(
    new RegExp(`/platform/platform-tenant-caps\\?tenantId=${DEV_TENANT_ID}`),
  );
  const dashboardCards = page.getByTestId("cap-cards-panel");
  await expect(dashboardCards).toBeVisible();
  await expect(page.getByTestId("cap-card")).toHaveCount(5); // notes + tags + seats + apiCalls + templates (cap-overview-caps.ts)
  const capCard = (name: string) => page.getByTestId("cap-card").filter({ hasText: name });
  await expect(capCard("Notes")).toContainText("12 of 10");
  await expect(capCard("Notes")).toContainText("None left");
  await expect(capCard("Tags")).toContainText("4 of 5");
  await expect(capCard("Tags")).not.toContainText("None left");
  await expect(capCard("Seats")).toContainText("2 of 5");
  await expect(capCard("Seats")).not.toContainText("None left");
  // apiCalls is unlimited (limit: null): a count without a denominator.
  const apiCallsCard = capCard("API calls");
  await expect(apiCallsCard).toContainText("12 · unlimited");
  await expect(apiCallsCard).not.toContainText(" of ");
  // templates is counter-only (showLimit: false) — a count with no limit,
  // percent badge or remaining hint.
  const templatesCard = capCard("Templates");
  await expect(templatesCard).toBeVisible();
  await expect(templatesCard).not.toContainText("%");
  await expect(templatesCard).not.toContainText(" of ");
  await expect(templatesCard).not.toContainText("left");

  // Layout classes from bundled-features only compile if styles.css scans that
  // source; otherwise the cards stack full-width. Measure the rendered boxes:
  // on a desktop viewport they share one row.
  const cards = page.getByTestId("cap-card");
  const firstCardBox = await cards.nth(0).boundingBox();
  const secondCardBox = await cards.nth(1).boundingBox();
  const thirdCardBox = await cards.nth(2).boundingBox();
  if (firstCardBox === null || secondCardBox === null || thirdCardBox === null) {
    throw new Error("cap-card boundingBox() returned null — card not visible/rendered");
  }
  // Sub-pixel layout rounding can offset boxes by a fraction of a pixel.
  expect(Math.abs(firstCardBox.y - secondCardBox.y)).toBeLessThan(2);
  expect(Math.abs(secondCardBox.y - thirdCardBox.y)).toBeLessThan(2);
  expect(firstCardBox.x).not.toBe(secondCardBox.x);
  expect(secondCardBox.x).not.toBe(thirdCardBox.x);
  const panelBox = await dashboardCards.boundingBox();
  if (panelBox === null) throw new Error("cap-cards-panel boundingBox() returned null");
  expect(firstCardBox.width).toBeLessThan(panelBox.width * 0.75);

  // biome-ignore lint/performance/useDomNodeTextContent: Playwright Locator.innerText(), compares rendered text; textContent() would include hidden nodes
  const deepLinkedCardsText = await dashboardCards.innerText();

  await captureScreenshot(page, "e2e-cap-overview/platform-tenant-caps");

  // TenantAdmin-facing dashboard (same admin also holds TenantAdmin on Dev
  // Tenant via server.ts memberships) resolves its own tenant with no
  // tenantId param — must show the SAME Dev Tenant numbers just deep-linked to.
  await page.goto("/tenant-admin/my-caps");
  const myCapsCards = page.getByTestId("cap-cards-panel");
  await expect(myCapsCards).toBeVisible();
  await expect(page.getByTestId("cap-card")).toHaveCount(5);
  // toHaveText() normalizes only the actual side, not a plain-string
  // expected — compare raw innerText on both sides instead.
  await expect(async () => {
    // biome-ignore lint/performance/useDomNodeTextContent: same rendered-text comparison as deepLinkedCardsText above
    expect(await myCapsCards.innerText()).toBe(deepLinkedCardsText);
  }).toPass();

  await captureScreenshot(page, "e2e-cap-overview/my-caps");
});
