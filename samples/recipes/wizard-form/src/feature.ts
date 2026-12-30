// Wizard Form Sample
// Shows: EditLayout.mode: "wizard" splitting one entityEdit screen into
// steps, a review step (kind: "extension") that reads the host form's
// live values through ExtensionSectionProps.values instead of its own
// fetch, and draft: true resuming an in-progress wizard via the bundled
// form-draft feature — the actual save/get/discard wiring is automatic
// client-side, this feature only turns the two flags on. The app mounts
// form-draft next to it. The bundled "config" feature is optional: with it
// the days a draft is kept become a setting.

// #region listings-feature
import { defineFeature } from "@cosmicdrift/kumiko-framework/engine";
import { listingEntity } from "./entities/listing";

export { listingEntity } from "./entities/listing";

const editorWrite = { access: { roles: ["TenantAdmin", "Admin", "User"] } } as const;
const openRead = {
  access: {
    openToAll: {
      reason:
        "any signed-in user may list and view listings; writes are still gated by editorWrite",
    },
  },
} as const;

export const listingsFeature = defineFeature("listings", (r) => {
  r.crud(listingEntity, { write: editorWrite, read: openRead });

  r.screen({
    id: "listing-wizard",
    type: "entityEdit",
    entity: "listing",
    layout: {
      mode: "wizard",
      draft: true,
      wizard: {
        aside: { upNext: true, finishDescription: "Publishes the listing." },
        saveAndCloseOnCreate: true,
        // UI-only: the write handler would still accept a vehicle listing.
        submitDisabledWhen: { field: "category", eq: "vehicles" },
      },
      sections: [
        {
          title: "Basics",
          subtitle: "Title and category",
          summaryField: "title",
          fields: ["title", "category"],
        },
        { title: "Pricing", subtitle: "Price and condition", fields: ["price", "condition"] },
        {
          kind: "extension",
          title: "Review",
          component: { react: { __component: "ListingReviewSection" } },
        },
      ],
    },
    access: editorWrite.access,
  });
  r.nav({ id: "new-listing", label: "listings:nav.new", screen: "listings:screen:listing-wizard" });
  r.translations({
    keys: {
      "listings:nav.new": { en: "New listing" },
      "screen:listing-wizard.title": { en: "Edit listing" },
      "screen:listing-wizard.create.title": { en: "New listing" },
      "listings:entity:listing:field:title": { en: "Title" },
      "listings:entity:listing:field:category": { en: "Category" },
      "listings:entity:listing:field:category:option:electronics": { en: "Electronics" },
      "listings:entity:listing:field:category:option:furniture": { en: "Furniture" },
      "listings:entity:listing:field:category:option:vehicles": { en: "Vehicles" },
      "listings:entity:listing:field:category:option:other": { en: "Other" },
      "listings:entity:listing:field:price": { en: "Price" },
      "listings:entity:listing:field:condition": { en: "Condition" },
      "listings:entity:listing:field:condition:option:new": { en: "New" },
      "listings:entity:listing:field:condition:option:used": { en: "Used" },
    },
  });
});
// #endregion listings-feature
