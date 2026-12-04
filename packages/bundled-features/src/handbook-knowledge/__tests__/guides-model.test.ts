import { describe, expect, test } from "bun:test";
import type { NavNode } from "@cosmicdrift/kumiko-renderer/headless";
import {
  findScreenQualifiedName,
  type GuideEntry,
  groupGuidesByArea,
  guidesForScreen,
  localScreenId,
  OTHER_AREA_KEY,
  searchGuides,
  withHeadingIds,
} from "../web/guides-model.ts";

function guide(id: string, title: string, questions: string[], screens: string[]): GuideEntry {
  return { id, kind: "process", title, questions, screens };
}

const mahnung = guide(
  "prozess-mahnung",
  "Mahnlauf starten",
  ["Wie mahne ich offene Posten?"],
  ["invoice-list"],
);
const auszug = guide(
  "prozess-auszug",
  "Auszug abwickeln",
  ["Wie ziehe ich einen Mieter aus?"],
  ["lease-list", "lease-detail"],
);
const mieter = guide(
  "prozess-mieter",
  "Mieter anlegen",
  ["Wie lege ich einen Mieter an?"],
  ["contact-list"],
);
const all = [mahnung, auszug, mieter];

describe("searchGuides", () => {
  test("every word must occur in title or questions, case-insensitive", () => {
    expect(searchGuides(all, "MIETER anlegen").map((entry) => entry.id)).toEqual([
      "prozess-mieter",
    ]);
    expect(searchGuides(all, "mieter zahlen")).toEqual([]);
  });

  test("a blank query keeps everything in order", () => {
    expect(searchGuides(all, "  ")).toEqual(all);
  });

  test("title hits and more matching questions rank first", () => {
    const ranked = searchGuides(all, "mieter").map((entry) => entry.id);
    expect(ranked).toEqual(["prozess-mieter", "prozess-auszug"]);
  });

  test("an inflected word of four letters or more finds its stem", () => {
    expect(searchGuides(all, "mietern").map((entry) => entry.id)).toContain("prozess-mieter");
  });

  test("a short word does not match through the stem rule", () => {
    expect(searchGuides([guide("a", "Abo", [], [])], "abos")).toEqual([]);
  });
});

describe("guidesForScreen and localScreenId", () => {
  test("matches guides that list the local screen id", () => {
    expect(guidesForScreen(all, "lease-detail")).toEqual([auszug]);
    expect(guidesForScreen(all, "unknown")).toEqual([]);
  });

  test("the local id is the part after :screen:", () => {
    expect(localScreenId("leases:screen:lease-list")).toBe("lease-list");
    expect(localScreenId("lease-list")).toBe("lease-list");
  });
});

function node(
  qualifiedName: string,
  label: string,
  screen: string | undefined,
  children: NavNode[] = [],
): NavNode {
  return { qualifiedName, label, order: 0, children, ...(screen !== undefined && { screen }) };
}

describe("groupGuidesByArea", () => {
  const tree: NavNode[] = [
    node("app:nav:money", "Geld", undefined, [
      node("app:nav:invoices", "Rechnungen", "billing:screen:invoice-list"),
    ]),
    node("app:nav:people", "Menschen", undefined, [
      node("app:nav:leases", "Verträge", "leases:screen:lease-list"),
    ]),
    node("app:nav:help", "Hilfe", "handbook-knowledge:screen:guides"),
  ];

  test("a guide lands in the top-level group of its first screen", () => {
    const areas = groupGuidesByArea(all, tree, "guides");
    expect(areas.map((area) => [area.key, area.guides.map((entry) => entry.id)])).toEqual([
      ["app:nav:money", ["prozess-mahnung"]],
      ["app:nav:people", ["prozess-auszug"]],
      [OTHER_AREA_KEY, ["prozess-mieter"]],
    ]);
  });

  test("the group holding the guides screen is not an area", () => {
    const helpGuide = guide("prozess-hilfe", "Hilfe nutzen", [], ["guides"]);
    const areas = groupGuidesByArea([helpGuide], tree, "guides");
    expect(areas.map((area) => area.key)).toEqual([OTHER_AREA_KEY]);
  });
});

describe("findScreenQualifiedName", () => {
  const features = [
    {
      featureName: "leases",
      screens: [{ id: "lease-list" }, { id: "leases:screen:lease-detail" }],
    },
  ];

  test("resolves a local screen id to its qualified name", () => {
    expect(findScreenQualifiedName(features, "lease-list")).toBe("leases:screen:lease-list");
    expect(findScreenQualifiedName(features, "lease-detail")).toBe("leases:screen:lease-detail");
  });

  test("an unknown screen has no qualified name", () => {
    expect(findScreenQualifiedName(features, "nope")).toBeUndefined();
  });
});

describe("withHeadingIds", () => {
  test("gives headings unique ids and lists the h2 entries", () => {
    const { html, headings } = withHeadingIds(
      "<h2>Schritte</h2><p>x</p><h3>Detail</h3><h2>Schritte</h2><h2>Wenn <em>es</em> klemmt &amp; mehr</h2>",
    );
    expect(headings).toEqual([
      { id: "schritte", title: "Schritte" },
      { id: "schritte-2", title: "Schritte" },
      { id: "wenn-es-klemmt-mehr", title: "Wenn es klemmt & mehr" },
    ]);
    expect(html).toContain('<h3 id="detail">Detail</h3>');
    expect(html).toContain('<h2 id="schritte-2">Schritte</h2>');
  });
});
