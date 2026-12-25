import { describe, expect, test } from "bun:test";
import type {
  ActionFormScreenDefinition,
  EntityListScreenDefinition,
} from "@cosmicdrift/kumiko-framework/ui-types";
import type { FeatureSchema } from "@cosmicdrift/kumiko-renderer";
import {
  callTitle,
  entityTitle,
  handlerLabel,
  openRecordLabel,
  resolvedHandlerLabel,
  stepRowText,
} from "../handler-label.ts";

const WRITE_HANDLER_QN = "billing:write:invoice:close";

const actionFormScreen: ActionFormScreenDefinition = {
  id: "invoice-close-form",
  type: "actionForm",
  handler: WRITE_HANDLER_QN,
  fields: { reason: { type: "text" } },
  layout: { sections: [{ title: "Close invoice", fields: ["reason"] }] },
};

const campaignListScreen: EntityListScreenDefinition = {
  id: "campaign-list",
  type: "entityList",
  entity: "campaign",
  columns: ["status"],
};

const FEATURES: readonly FeatureSchema[] = [
  { featureName: "billing", entities: {}, screens: [actionFormScreen] },
];

function t(key: string): string {
  return key === "screen:invoice-close-form.title" ? "Rechnung abschließen" : key;
}

describe("handlerLabel", () => {
  test("resolves the handler's form screen title when a translation exists", () => {
    expect(handlerLabel(FEATURES, WRITE_HANDLER_QN, t)).toBe("Rechnung abschließen");
  });

  test("falls back to the raw handler QN when no screen resolves for it", () => {
    expect(handlerLabel(FEATURES, "billing:write:other:do", t)).toBe("billing:write:other:do");
  });

  test("an update's own title beats the entity list title, which only names the entity", () => {
    const features: readonly FeatureSchema[] = [
      {
        featureName: "campaigns",
        entities: {},
        screens: [campaignListScreen],
      },
    ];
    const titles: Readonly<Record<string, string>> = {
      "screen:campaign-list.title": "Campaigns",
      "campaigns:write:campaign:update:title": "Update campaign",
    };
    const translate = (key: string): string => titles[key] ?? key;
    expect(handlerLabel(features, "campaigns:write:campaign:update", translate)).toBe(
      "Update campaign",
    );
    expect(handlerLabel(features, "campaigns:write:campaign:archive", translate)).toBe("Campaigns");
  });

  test("the handler's own action form title beats its handler title", () => {
    const both = (key: string): string =>
      key === "screen:invoice-close-form.title"
        ? "Rechnung abschließen"
        : key === `${WRITE_HANDLER_QN}:title`
          ? "Close invoice"
          : key;
    expect(handlerLabel(FEATURES, WRITE_HANDLER_QN, both)).toBe("Rechnung abschließen");
  });

  test("falls back to the raw handler QN when a screen resolves but has no translation", () => {
    const untranslated = (key: string): string => key;
    expect(handlerLabel(FEATURES, WRITE_HANDLER_QN, untranslated)).toBe(WRITE_HANDLER_QN);
  });
});

describe("resolvedHandlerLabel", () => {
  test("is the resolved title when one exists, undefined when only the raw QN is left", () => {
    expect(resolvedHandlerLabel(FEATURES, WRITE_HANDLER_QN, t)).toBe("Rechnung abschließen");
    expect(resolvedHandlerLabel(FEATURES, "billing:write:other:do", t)).toBeUndefined();
  });
});

describe("stepRowText", () => {
  test("appends the records after the title, or shows the title alone", () => {
    expect(stepRowText("Start campaign", "Spring sale")).toBe("Start campaign: Spring sale");
    expect(stepRowText("Start campaign", undefined)).toBe("Start campaign");
  });
});

describe("entityTitle and openRecordLabel", () => {
  const features: readonly FeatureSchema[] = [
    { featureName: "campaigns", entities: {}, screens: [campaignListScreen] },
  ];
  const titles: Readonly<Record<string, string>> = {
    "screen:campaign-list.title": "Campaigns",
    "ai-agent:entity.vehicle": "vehicle",
    "ai-agent:ui.openRecord": "Open ›",
  };
  const translate = (key: string, params?: Readonly<Record<string, unknown>>): string =>
    key === "ai-agent:ui.openRecordOf"
      ? `Open ${String(params?.["entity"])} ›`
      : (titles[key] ?? key);

  test("the app's singular entity name wins, then the entity screen title, then the raw name", () => {
    expect(entityTitle(features, "vehicle", translate)).toBe("vehicle");
    expect(entityTitle(features, "campaign", translate)).toBe("Campaigns");
    expect(entityTitle(features, "lead", translate)).toBe("lead");
  });

  test("one target reads plain Open, several name their entity", () => {
    expect(openRecordLabel(features, "vehicle", 1, translate)).toBe("Open ›");
    expect(openRecordLabel(features, "vehicle", 2, translate)).toBe("Open vehicle ›");
  });
});

describe("callTitle", () => {
  const translate = (key: string) => (key === "app:title.start" ? "Kampagne starten" : key);

  test("an i18n key title is translated", () => {
    expect(
      callTitle(FEATURES, { handlerQn: WRITE_HANDLER_QN, title: "app:title.start" }, translate),
    ).toBe("Kampagne starten");
  });

  test("a literal title is shown as is", () => {
    expect(
      callTitle(FEATURES, { handlerQn: WRITE_HANDLER_QN, title: "Fahrzeug anlegen" }, translate),
    ).toBe("Fahrzeug anlegen");
  });

  test("without a title the handler label is used", () => {
    expect(callTitle(FEATURES, { handlerQn: WRITE_HANDLER_QN }, t)).toBe("Rechnung abschließen");
  });
});
