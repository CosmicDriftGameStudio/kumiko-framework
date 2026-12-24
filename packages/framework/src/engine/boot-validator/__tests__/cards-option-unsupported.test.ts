// layout.sectionStyle and the section width only take effect on projectionDetail; configEdit
// and actionForm must reject them at boot instead of ignoring them.
import { describe, expect, test } from "bun:test";
import { booting } from "../../__tests__/boot-fixtures.ts";
import { createTenantConfig } from "../../config-helpers.ts";
import { type Loose, registerWrites, screenFrom } from "./_screen-fixtures.ts";

const shop = (screen: Loose) => (layout: Loose) =>
  booting("shop", (r) => {
    r.config({ keys: { "site-name": createTenantConfig("text", { default: "" }) } });
    registerWrites(r, "item:rename");
    r.screen(screenFrom({ id: "edit", fields: { name: { type: "text" } }, ...screen, layout }));
  });
const configKeys = { name: "shop:config:site-name" };
const section = { title: "Main", fields: ["name"] };

describe.each([
  ["configEdit", shop({ type: "configEdit", scope: "tenant", configKeys })],
  ["actionForm", shop({ type: "actionForm", handler: "shop:write:item:rename" })],
] as const)("%s", (kind, withLayout) => {
  test("rejects the layout options of a projectionDetail, a plain layout boots", () => {
    expect(withLayout({ sections: [section] })).not.toThrow();
    expect(withLayout({ sectionStyle: "cards", sections: [section] })).toThrow(
      `(${kind}) sets layout.sectionStyle`,
    );
    expect(withLayout({ sections: [{ ...section, width: "half" }] })).toThrow(
      `(${kind}) section "Main" sets width`,
    );
  });
});
