// What a projectionDetail shows of its record: title, status, metrics, resolved references, and
// what stands there instead when the record cannot be loaded.

import { describe, expect, test } from "bun:test";
import {
  type ProjectionDetailScreenDefinition,
  SYSTEM_REFERENCE_LABELS,
} from "@cosmicdrift/kumiko-framework/ui-types";
import type { FormatSpec } from "@cosmicdrift/kumiko-types/screen";
import { REFERENCE_COMBOBOX_LIMIT } from "../../hooks/reference-limits.ts";
import { PageHeaderSlotAvailableProvider } from "../../page-header-slot.ts";
import type { CorePrimitives } from "../../primitives.tsx";
import { createStubNav } from "../../testing.ts";
import { screen, waitFor } from "../../web/__tests__/test-utils.tsx";
import {
  isRecordProgressArray,
  readSteps,
  serverText,
} from "../projection-detail-guidance-data.ts";
import { buildSubtitleParts } from "../projection-detail-navigation.ts";
import { uniqueLabelKeys } from "../unique-label-keys.ts";
import {
  detailScreen,
  failedWrite,
  pagedRows,
  press,
  type ScreenSetup,
  showScreen,
} from "./_screen-stage.tsx";

type DetailOverrides = Partial<ProjectionDetailScreenDefinition>;
const DETAIL = "app:query:rent:detail";
const RENT = { id: "rent-1", name: "Rent for April", state: "in_review", due: "2026-11-05" };

describe("projectionDetail loading its record", () => {
  test("a failed load offers a retry instead of the form, the retry shows the record", async () => {
    let calls = 0;
    showScreen(detailScreen(), {
      entityId: "rent-1",
      server: {
        query: async () => {
          calls += 1;
          return calls === 1 ? failedWrite : { isSuccess: true, data: RENT as never };
        },
      },
    });
    await screen.findByTestId("kumiko-screen-retry");
    expect(screen.queryByTestId("form-body")).toBeNull();
    await press("kumiko-screen-retry");
    expect((await screen.findByTestId("form-body")).textContent).toBe("Rent for April");
    expect(screen.queryByTestId("kumiko-screen-error")).toBeNull();
  });

  // A singleton query finds its row through the session, so no id may reach it from the path.
  test.each([
    ["without a path id", undefined],
    ["with a stray path id", "attacker-controlled-id"],
  ])("a singleton %s queries without an id and shows the record", async (_which, entityId) => {
    const { queries } = showScreen(detailScreen({ singleton: true }), {
      data: RENT,
      ...(entityId && { entityId }),
    });
    expect((await screen.findByTestId("form-body")).textContent).toBe("Rent for April");
    expect(screen.queryByTestId("kumiko-screen-projection-detail-missing-id")).toBeNull();
    expect(queries).toEqual([{ type: DETAIL, payload: {} }]);
  });

  test("a missing singleton record is reported without the ignored path id", async () => {
    showScreen(detailScreen({ singleton: true }), {
      entityId: "99",
      server: { query: async () => ({ isSuccess: true, data: null as never }) },
    });
    const { textContent } = await screen.findByTestId("kumiko-screen-record-missing");
    expect(textContent).toContain("This record was not found.");
    expect(textContent).not.toContain("99");
  });

  test("any other screen without a path id says that it needs one", async () => {
    showScreen(detailScreen(), { data: RENT });
    const banner = await screen.findByTestId("kumiko-screen-projection-detail-missing-id");
    expect(banner.textContent).toContain("rent-detail");
  });
});

/** A page header, badges and metrics; the form shows a title only if it is handed one. */
const headPrimitives: Partial<CorePrimitives> = {
  PageHeader: ({ title, status }) => (
    <>
      <h1>{title}</h1>
      {status}
    </>
  ),
  StatusBadge: ({ value, tone, testId }) => (
    <span data-testid={testId} data-tone={tone}>
      {value}
    </span>
  ),
  Metric: ({ value, testId }) => <span data-testid={testId}>{value}</span>,
  MetricBand: ({ children }) => children,
  Form: ({ title, headerRegion, children }) => (
    <>
      {headerRegion}
      {title !== undefined && <h2>{title}</h2>}
      {children}
    </>
  ),
};

describe("projectionDetail head", () => {
  const openWithHead = (overrides: DetailOverrides) =>
    showScreen(detailScreen({ singleton: true, ...overrides }), {
      data: RENT,
      primitives: headPrimitives,
      translations: { en: { "app.state.in_review": "In review" } },
      frame: (view) => (
        <PageHeaderSlotAvailableProvider value={true}>{view}</PageHeaderSlotAvailableProvider>
      ),
    });

  test.each<[string, DetailOverrides, string]>([
    ["the record's recordTitleField", { recordTitleField: "name" }, "Rent for April"],
    ["the screen title without one", {}, "rent-detail"],
  ])("the page header shows %s, the form repeats no title", async (_what, overrides, title) => {
    openWithHead(overrides);
    await waitFor(() =>
      expect(screen.getAllByRole("heading").map(({ textContent }) => textContent)).toEqual([title]),
    );
  });

  const stateFormat: FormatSpec = { format: "enumOption", keyPrefix: "app.state." };
  const withFormattedField: DetailOverrides["layout"] = {
    sections: [{ title: "s", fields: [{ field: "state", renderer: stateFormat }] }],
  };
  type Tone = "accent" | "critical" | "violet" | "warn";
  test.each<[string, DetailOverrides, string, Tone]>([
    ["raw without any format", {}, "in_review", "warn"],
    [
      "in statusFormat",
      { header: { title: "name", statusFormat: stateFormat } },
      "In review",
      "warn",
    ],
    ["in the layout field's format", { layout: withFormattedField }, "In review", "warn"],
    ["raw in accent", {}, "in_review", "accent"],
    ["raw in violet", {}, "in_review", "violet"],
    ["raw in critical", {}, "in_review", "critical"],
  ])("the status is %s, its tone follows the raw value", async (_what, overrides, text, tone) => {
    openWithHead({
      ...overrides,
      header: {
        title: "name",
        status: "state",
        statusTones: { in_review: tone },
        ...overrides.header,
      },
    });
    const [badge] = await screen.findAllByTestId("kumiko-screen-projection-detail-status");
    expect(badge?.textContent).toBe(text);
    expect(badge?.dataset["tone"]).toBe(tone);
  });

  test.each<[string, { format?: FormatSpec }, string]>([
    ["with a format", { format: { format: "date" } }, "11/05/2026"],
    ["raw without one", {}, "2026-11-05"],
  ])("a metric shows its value %s", async (_what, format, text) => {
    openWithHead({ metrics: [{ field: "due", label: "Due", ...format }] });
    const metric = await screen.findByTestId("kumiko-screen-projection-detail-metric-due");
    expect(metric.textContent).toBe(text);
  });

  test("a metric without a value shows the dash instead of an empty tile", async () => {
    openWithHead({ metrics: [{ field: "missing", label: "Missing" }] });
    const metric = await screen.findByTestId("kumiko-screen-projection-detail-metric-missing");
    expect(metric.textContent).toBe("—");
  });
});

// A projection's fields have no entity behind them: refEntity on the field names the target.
describe("projectionDetail reference fields", () => {
  // More rows than one lookup page holds; the record points at the last one.
  const properties = Array.from({ length: REFERENCE_COMBOBOX_LIMIT + 10 }, (_, index) => ({
    id: `prop-${index + 1}`,
    name: `Property ${index + 1}`,
  }));
  const last = properties.at(-1) ?? { id: "", name: "" };
  const setup: ScreenSetup = {
    entityId: "rent-1",
    answers: {
      [DETAIL]: {
        id: "rent-1",
        userId: "u-1",
        actedBy: SYSTEM_REFERENCE_LABELS["user:user"]?.id,
        ip: "10.0.0.1",
        propertyId: last.id,
      },
      "app:query:property:list": pagedRows(properties),
      // The directory a tenant admin may read, unlike the user list itself.
      "tenant:query:member-directory": [{ id: "u-1", label: "Jane Doe" }],
    },
  };

  test("show the target's label, the system user its own, a plain field its value", async () => {
    const user = { refEntity: "user:user", refLabelField: "displayName" };
    const fields = [
      { field: "userId", ...user },
      { field: "actedBy", ...user },
      "ip",
      { field: "propertyId", refEntity: "property", refLabelField: "name" },
    ];
    showScreen(detailScreen({ layout: { sections: [{ fields }] } }), setup);
    const text = (field: string) => screen.getByTestId(`field-value-${field}`).textContent;
    await waitFor(() =>
      expect(["userId", "actedBy", "ip", "propertyId"].map(text)).toEqual([
        "Jane Doe",
        "System",
        "10.0.0.1",
        last.name,
      ]),
    );
  });
});

describe("buildSubtitleParts", () => {
  type Parts = Parameters<typeof buildSubtitleParts>[0];
  const submittedAt: Parts[number] = { field: "submittedAt", format: { format: "date" } };
  test.each<[string, Parts, string | null, string, [string, string][]]>([
    [
      "a format applies to its part only",
      ["kind", submittedAt],
      "2026-10-31T09:42:00.000Z",
      "en-US",
      [
        ["kind", "bug"],
        ["submittedAt", "10/31/2026"],
      ],
    ],
    [
      "dates follow the locale",
      [submittedAt],
      "2026-10-31T09:42:00.000Z",
      "de",
      [["submittedAt", "31.10.2026"]],
    ],
    ["a formatted part without a value goes", [submittedAt], null, "en", []],
  ])("%s", (_what, spec, value, locale, expected) => {
    const parts = buildSubtitleParts(
      spec,
      { kind: "bug", submittedAt: value },
      createStubNav(),
      [],
      undefined,
      undefined,
      (key) => key,
      locale,
    );
    expect(parts.map(({ field, text }) => [field, text])).toEqual(expected);
  });
});

describe("guidance data from the server", () => {
  test("a repeated step id keeps the first step", () => {
    const steps = readSteps([
      { id: "a", title: "First" },
      { id: "b", title: "Other" },
      { id: "a", title: "Duplicate" },
    ]);
    expect(steps.map(({ id, title }) => [id, title])).toEqual([
      ["a", "First"],
      ["b", "Other"],
    ]);
  });

  test("a step keeps its i18n keys and printable params; an unknown key shows the literal", () => {
    const [step] = readSteps([
      {
        id: "a",
        title: "Literal",
        i18nKey: "k.title",
        detailI18nKey: "k.detail",
        params: { n: 2, bad: {} },
      },
    ]);
    expect(step).toMatchObject({ i18nKey: "k.title", detailI18nKey: "k.detail" });
    expect(step?.params).toEqual({ n: 2 });
    const translate = (key: string, params?: Readonly<Record<string, unknown>>) =>
      key === "k.title" ? `Title ${params?.["n"]}` : key;
    expect(serverText(translate, "Literal", "k.title", step?.params)).toBe("Title 2");
    expect(serverText(translate, "Literal", "k.detail", step?.params)).toBe("Literal");
    expect(serverText(translate, "Literal", undefined, undefined)).toBe("Literal");
  });

  test.each([
    ["accepts text and number params", { name: "x", n: 2 }, true],
    ["rejects a param that would show as [object Object]", { n: { a: 1 } }, false],
  ])("isRecordProgressArray %s", (_what, params, isValid) => {
    const steps = [{ id: "a", label: "A", done: false, i18nKey: "k.a", params }];
    expect(isRecordProgressArray([{ title: "Setup", currentIndex: 0, steps }])).toBe(isValid);
  });

  test("uniqueLabelKeys gives repeated labels their own keys", () => {
    expect(new Set(uniqueLabelKeys(["Home", "Orders", "Home"])).size).toBe(3);
  });
});
