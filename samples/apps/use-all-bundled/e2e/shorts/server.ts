// @runtime test
// Boot for the shorts recording only: the dev app plus the supplier/customer demo feature and the
// field-approval host it needs, so the regular dev, e2e and screenshot runs keep their navigation.
import {
  createFieldApprovalFeature,
  FIELD_APPROVAL_FEATURE_NAME,
} from "@cosmicdrift/kumiko-bundled-features/field-approval";
import { runDevApp } from "@cosmicdrift/kumiko-dev-server";
import { createE2eSeedRoutes } from "@cosmicdrift/kumiko-dev-server/testing";
import { devAppOptions } from "../../src/app/dev-app-options";
import {
  ACCOUNTANT_ROLE,
  SHORTS_STAGE_ROLES,
  SUPPLIER_ENTITY,
  shortsDemoFeature,
} from "../../src/app/shorts-demo-feature";
import { BUNDLED_JOIN_HOSTS, TAGS_NOTES_ROLES } from "../../src/run-config";

await runDevApp({
  ...devAppOptions,
  features: [
    ...devAppOptions.features.filter((feature) => feature.name !== FIELD_APPROVAL_FEATURE_NAME),
    // The stage hosts a supplier whose IBAN an accountant approves.
    createFieldApprovalFeature({
      roles: [...TAGS_NOTES_ROLES, ACCOUNTANT_ROLE],
      parents: [...BUNDLED_JOIN_HOSTS, SUPPLIER_ENTITY],
    }),
    shortsDemoFeature,
  ],
  extraRoutes: [
    ...devAppOptions.extraRoutes,
    ...createE2eSeedRoutes({ extraRoles: SHORTS_STAGE_ROLES }),
  ],
});
