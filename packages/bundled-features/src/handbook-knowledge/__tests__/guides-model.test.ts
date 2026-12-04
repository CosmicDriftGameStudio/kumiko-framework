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
  test("matches case-insensitive and ranks by the number of matching words", () => {
    expect(searchGuides(all, "MIETER anlegen").map((entry) => entry.id)).toEqual([
      "prozess-mieter",
      "prozess-auszug",
    ]);
    expect(searchGuides(all, "zahlen")).toEqual([]);
  });

  test("a whole sentence finds the guide that matches most of its words", () => {
    const heizung = guide(
      "prozess-heizung",
      "Heizungsausfall melden",
      ["Was tun, wenn die Heizung kalt bleibt?"],
      ["ticket-list"],
    );
    const ranked = searchGuides([...all, heizung], "heizung kalt mieter ruft an");
    expect(ranked.map((entry) => entry.id)).toEqual([
      "prozess-heizung",
      "prozess-auszug",
      "prozess-mieter",
    ]);
  });

  test("words under three letters are ignored unless nothing longer is left", () => {
    expect(searchGuides(all, "an mahnlauf").map((entry) => entry.id)).toEqual(["prozess-mahnung"]);
    expect(searchGuides([guide("a", "Ab Datum", [], [])], "ab").map((entry) => entry.id)).toEqual([
      "a",
    ]);
  });

  test("a blank query keeps everything in order", () => {
    expect(searchGuides(all, "  ")).toEqual(all);
  });

  test("equal scores are ordered by title", () => {
    const ranked = searchGuides(all, "mieter").map((entry) => entry.id);
    expect(ranked).toEqual(["prozess-auszug", "prozess-mieter"]);
  });

  test("an inflected word of four letters or more finds its stem", () => {
    expect(searchGuides(all, "mietern").map((entry) => entry.id)).toContain("prozess-mieter");
  });

  test("a short word does not match through the stem rule", () => {
    expect(searchGuides([guide("a", "Abo", [], [])], "abos")).toEqual([]);
  });

  test("a word found on most pages only counts when no other word hits", () => {
    const schaden = guide(
      "prozess-schaden",
      "Einen Schaden erfassen",
      ["Die Heizung ist kalt und der Mieter ruft an."],
      ["ticket-list"],
    );
    const tenantPages = Array.from({ length: 9 }, (_unused, index) =>
      guide(`prozess-mieter-${index}`, `Mieter Thema ${index}`, [`Frage zum Mieter ${index}`], []),
    );
    const catalog = [...tenantPages, schaden];
    expect(searchGuides(catalog, "heizung kalt mieter ruft an").map((entry) => entry.id)).toEqual([
      "prozess-schaden",
    ]);
    expect(searchGuides(catalog, "mieter")).toHaveLength(10);
  });
});

describe("guidesForScreen and localScreenId", () => {
  test("matches guides that list the local screen id", () => {
    expect(guidesForScreen(all, "lease-detail")).toEqual([auszug]);
    expect(guidesForScreen(all, "unknown")).toEqual([]);
  });

  test("a guide that lists the screen first comes before one that lists it later, then catalog order", () => {
    const later = guide("later", "Später", [], ["lease-detail", "lease-list"]);
    const firstA = guide("first-a", "Erste A", [], ["lease-list"]);
    const firstB = guide("first-b", "Erste B", [], ["lease-list", "lease-detail"]);
    expect(guidesForScreen([later, firstA, firstB], "lease-list").map((entry) => entry.id)).toEqual(
      ["first-a", "first-b", "later"],
    );
  });

  test("on equal positions the guide with more screens of the same feature comes first", () => {
    const featureOf = (screenId: string): string | undefined =>
      screenId.startsWith("lease-") ? "leasing" : "billing";
    const wide = guide(
      "mahnen",
      "Mahnen",
      [],
      [
        "lease-list",
        "lease-list-mahnung-faellig",
        "lease-detail",
        "lease-detail-mietkonto",
        "lease-terminate",
      ],
    );
    const narrow = guide("anlegen", "Anlegen", [], ["lease-list", "invoice-form"]);
    const ordered = guidesForScreen([narrow, wide], "lease-list", {
      feature: "leasing",
      featureOfScreen: featureOf,
    });
    expect(ordered.map((entry) => entry.id)).toEqual(["mahnen", "anlegen"]);
    expect(guidesForScreen([narrow, wide], "lease-list").map((entry) => entry.id)).toEqual([
      "anlegen",
      "mahnen",
    ]);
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

  test("later screens of a guide are tried when the first has no nav", () => {
    const detailFirst = guide("p", "Vertrag prüfen", [], ["lease-detail", "lease-list"]);
    const areas = groupGuidesByArea([detailFirst], tree, "guides");
    expect(areas.map((area) => area.key)).toEqual(["app:nav:people"]);
  });

  test("a guide without any nav screen goes to the group with most navs of its feature", () => {
    const featureTree: NavNode[] = [
      node("app:nav:a", "Alpha", undefined, [node("app:nav:a1", "A1", "leases:screen:one")]),
      node("app:nav:b", "Beta", undefined, [
        node("app:nav:b1", "B1", "leases:screen:two"),
        node("app:nav:b2", "B2", "leases:screen:three"),
      ]),
    ];
    const orphan = guide("p", "Vertrag ändern", [], ["lease-edit"]);
    const areas = groupGuidesByArea([orphan], featureTree, "guides", (screenId) =>
      screenId === "lease-edit" ? "leases" : undefined,
    );
    expect(areas.map((area) => [area.key, area.guides.length])).toEqual([["app:nav:b", 1]]);
  });

  test("groups with the same label are one area; only true leftovers land in other", () => {
    const twin: NavNode[] = [
      node("app:nav:x", "Abrechnung", undefined, [node("n1", "N1", "billing:screen:s1")]),
      node("app:nav:y", "Abrechnung", undefined, [node("n2", "N2", "costs:screen:s2")]),
    ];
    const areas = groupGuidesByArea(
      [
        guide("g1", "Eins", [], ["s1"]),
        guide("g2", "Zwei", [], ["s2"]),
        guide("g3", "Drei", [], ["zzz"]),
      ],
      twin,
      "guides",
    );
    expect(areas.map((area) => [area.label, area.guides.map((entry) => entry.id)])).toEqual([
      ["Abrechnung", ["g1", "g2"]],
      ["", ["g3"]],
    ]);
  });

  test("groups whose labels translate to the same text are one area", () => {
    const twin: NavNode[] = [
      node("app:nav:x", "billing.label", undefined, [node("n1", "N1", "billing:screen:s1")]),
      node("app:nav:y", "costs.label", undefined, [node("n2", "N2", "costs:screen:s2")]),
    ];
    const areas = groupGuidesByArea(
      [guide("g1", "Eins", [], ["s1"]), guide("g2", "Zwei", [], ["s2"])],
      twin,
      "guides",
      () => undefined,
      () => "Abrechnung",
    );
    expect(areas.map((area) => [area.label, area.guides.length])).toEqual([["billing.label", 2]]);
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
