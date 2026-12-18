// A new option on the broadcast form must come with an English text, or the form shows the raw value.
// The German texts are held to the English catalog by the locale-de completeness test.

import { describe, expect, test } from "bun:test";
import { BroadcastScreens } from "../constants.ts";
import { createBroadcastsFeature } from "../feature.ts";
import { BROADCASTS_I18N } from "../i18n.ts";

const feature = createBroadcastsFeature();
const optionKey = (field: string, value: string) =>
  `broadcasts:entity:__action-form__:field:${field}:option:${value}`;

describe("broadcast form options", () => {
  for (const screenId of [BroadcastScreens.form, BroadcastScreens.editForm]) {
    test(`${screenId}: every static option has an English text`, () => {
      const screen = Object.values(feature.screens).find((s) => s.id === screenId);
      if (screen === undefined || screen.type !== "actionForm") throw new Error(`no ${screenId}`);
      let checked = 0;
      for (const [field, def] of Object.entries(screen.fields)) {
        if (def.type !== "select" && def.type !== "multiSelect") continue;
        for (const option of def.options) {
          expect(BROADCASTS_I18N[optionKey(field, option)]?.en).toBeTruthy();
          checked += 1;
        }
      }
      expect(checked).toBe(4);
    });
  }
});
