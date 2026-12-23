import { createEntity, createTextField, defineFeature } from "@cosmicdrift/kumiko-framework/engine";

const label = createTextField({ personal: false, reason: "test_fixture" });

function singleEntityFeature(
  featureName: string,
  entityName: string,
  fields: Record<string, typeof label>,
) {
  return defineFeature(featureName, (r) => {
    r.entity(createEntity({ name: entityName, table: `read_apptpl_${entityName}s`, fields }));
  });
}

export const alphaFeature = singleEntityFeature("apptpl-alpha", "alpha", { label });
export const betaFeature = singleEntityFeature("apptpl-beta", "beta", { label });
export const widerAlphaFeature = singleEntityFeature("apptpl-alpha", "alpha", {
  label,
  note: label,
});
