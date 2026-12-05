import { describe, expect, test } from "bun:test";
import { SELECT_OPTION_TONES } from "../fields.ts";
import { DASHBOARD_STAT_TONES } from "../screen-dashboard.ts";
import { LIST_BADGE_TONES } from "../screen-entity-list.ts";
import {
  UI_TONES,
  uiToneOfDashboardStatTone,
  uiToneOfListBadgeTone,
  uiToneOfSelectOptionTone,
  uiToneOfWord,
} from "../ui-tone.ts";

describe("ui tone mapping", () => {
  test("select option tones map one to one, neutral becomes muted", () => {
    expect(uiToneOfSelectOptionTone("ok")).toBe("ok");
    expect(uiToneOfSelectOptionTone("warn")).toBe("warn");
    expect(uiToneOfSelectOptionTone("bad")).toBe("bad");
    expect(uiToneOfSelectOptionTone("critical")).toBe("critical");
    expect(uiToneOfSelectOptionTone("accent")).toBe("accent");
    expect(uiToneOfSelectOptionTone("neutral")).toBe("muted");
  });

  test("list badge tones map positive to ok and negative to bad", () => {
    expect(uiToneOfListBadgeTone("positive")).toBe("ok");
    expect(uiToneOfListBadgeTone("warn")).toBe("warn");
    expect(uiToneOfListBadgeTone("negative")).toBe("bad");
    expect(uiToneOfListBadgeTone("neutral")).toBe("muted");
    expect(uiToneOfListBadgeTone("info")).toBe("info");
    expect(uiToneOfListBadgeTone("violet")).toBe("violet");
  });

  test("dashboard stat tones: default stays uncoloured", () => {
    expect(uiToneOfDashboardStatTone("default")).toBeUndefined();
    expect(uiToneOfDashboardStatTone("positive")).toBe("ok");
    expect(uiToneOfDashboardStatTone("ok")).toBe("ok");
    expect(uiToneOfDashboardStatTone("warn")).toBe("warn");
    expect(uiToneOfDashboardStatTone("negative")).toBe("bad");
  });

  test("uiToneOfWord accepts words of every set and rejects unknown ones", () => {
    expect(uiToneOfWord("critical")).toBe("critical");
    expect(uiToneOfWord("negative")).toBe("bad");
    expect(uiToneOfWord("violet")).toBe("violet");
    expect(uiToneOfWord("default")).toBeUndefined();
    expect(uiToneOfWord("purple")).toBeUndefined();
    expect(uiToneOfWord("toString")).toBeUndefined();
  });

  test("every word of the three sets resolves to a member of UI_TONES or stays uncoloured", () => {
    const words = [...SELECT_OPTION_TONES, ...LIST_BADGE_TONES, ...DASHBOARD_STAT_TONES];
    for (const word of words) {
      const tone = uiToneOfWord(word);
      if (tone !== undefined) expect(UI_TONES).toContain(tone);
    }
  });
});
