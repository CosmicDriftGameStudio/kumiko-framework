import { describe, expect, spyOn, test } from "bun:test";
import { PII_ERASED_SENTINEL } from "@cosmicdrift/kumiko-types/kms-adapter-types";
import type { ListColumnViewModel, ListRowViewModel } from "../../headless/index.ts";

await import("../test-setup/react-native-web-alias.ts");
const { rowStatusTone, cellText, detailText, fileDisplayOf, isUndrawableCell, timeText } =
  await import("../data-table-text.ts");

const status: ListColumnViewModel = {
  field: "status",
  label: "Status",
  type: "select",
  sortable: false,
};
const severity: ListColumnViewModel = {
  field: "severity",
  label: "Schweregrad",
  type: "select",
  sortable: false,
  optionTones: { minor: "warn" },
};
const row: ListRowViewModel = {
  id: "1",
  values: { id: "1", status: "monitoring", severity: "minor" },
};

describe("rowStatusTone", () => {
  test("takes the tone of the first status or badge column that has one", () => {
    expect(rowStatusTone([status, severity], row, status, undefined)).toBe("warn");
  });

  test("falls back to the tone of the row itself", () => {
    expect(rowStatusTone([status], row, status, () => "bad")).toBe("bad");
  });

  test("is undefined when nothing carries a tone", () => {
    expect(rowStatusTone([status], row, status, undefined)).toBeUndefined();
  });
});

describe("rowStatusTone of an enumOption column", () => {
  const enumColumn: ListColumnViewModel = {
    field: "status",
    label: "Status",
    type: "text",
    sortable: false,
    renderer: { format: "enumOption", keyPrefix: "x:option:", tones: { monitoring: "bad" } },
  };

  test("takes the tone its format spec declares", () => {
    expect(rowStatusTone([enumColumn], row, undefined, undefined)).toBe("bad");
  });

  test("a column without declared tones gives the row none", () => {
    const plain: ListColumnViewModel = {
      ...enumColumn,
      renderer: { format: "enumOption", keyPrefix: "x:option:" },
    };
    expect(rowStatusTone([plain], row, undefined, undefined)).toBeUndefined();
  });
});

describe("a structured value without a format", () => {
  const usedBy: ListColumnViewModel = {
    field: "usedBy",
    label: "Verwendet von",
    type: "text",
    sortable: false,
  };
  const rowOf = (value: unknown): ListRowViewModel => ({ id: "1", values: { usedBy: value } });

  test("is not drawn as [object Object]", () => {
    for (const value of [{ feature: "a" }, [{ feature: "a" }]]) {
      expect(isUndrawableCell(rowOf(value), usedBy)).toBe(true);
      expect(cellText(rowOf(value), usedBy, "de-DE", (key) => key)).toBe("");
    }
  });

  test("plain lists stay readable", () => {
    expect(isUndrawableCell(rowOf(["a", "b"]), usedBy)).toBe(false);
    expect(cellText(rowOf(["a", "b"]), usedBy, "de-DE", (key) => key)).toBe("a, b");
  });
});

describe("cellText of raw values", () => {
  const t = (key: string): string => key;
  const textColumn: ListColumnViewModel = {
    field: "value",
    label: "Wert",
    type: "text",
    sortable: false,
  };
  const rowOf = (value: unknown): ListRowViewModel => ({ id: "1", values: { value } });

  test("an array reads as a comma separated list with spaces", () => {
    expect(cellText(rowOf(["Admin", "TenantAdmin"]), textColumn, "de-DE", t)).toBe(
      "Admin, TenantAdmin",
    );
  });

  test("a reference column reads the label its lookup closure resolves, not the id", () => {
    const reference: ListColumnViewModel = {
      ...textColumn,
      type: "reference",
      renderer: (value) => (value === "id-1" ? "Musterstrasse 1" : "?"),
    };
    expect(cellText(rowOf("id-1"), reference, "de-DE", t)).toBe("Musterstrasse 1");
  });

  test("a file column shows no file id as text", () => {
    const file: ListColumnViewModel = { ...textColumn, fileDisplay: { kind: "file" } };
    expect(cellText(rowOf("01a25b6c-2659-7022-81ed-c7386f8f4e8f"), file, "de-DE", t)).toBe("");
  });

  test("a column whose React cell draws the file names it in the native branch and shows no id", () => {
    const file: ListColumnViewModel = {
      ...textColumn,
      renderer: { react: { __component: "FileCell" }, native: { format: "file" } },
    };
    expect(file.fileDisplay).toBeUndefined();
    expect(fileDisplayOf(file)).toEqual({ kind: "file" });
    expect(cellText(rowOf("01a25b6c-2659-7022-81ed-c7386f8f4e8f"), file, "de-DE", t)).toBe("");
    expect(isUndrawableCell(rowOf("x"), file)).toBe(false);
  });

  test("an ISO string in a text column reads as the short date", () => {
    expect(cellText(rowOf("2020-01-05T10:00:00.000Z"), textColumn, "de-DE", t)).toBe("05.01.20");
  });

  test("an ISO string of today reads as today in the detail", () => {
    const at = "2026-12-08T10:14:30.910Z";
    expect(detailText(rowOf(at), textColumn, "de-DE", t, Date.parse(at))).toStartWith(
      "kumiko.timeline.today, ",
    );
  });

  const translations: Readonly<Record<string, string>> = {
    "roles.admin": "Administrator",
    "notify.label": "Statusmeldung",
  };
  const translate = (key: string): string => translations[key] ?? key;

  test("a native enumOption translates each array entry under the key prefix, an unknown one stays raw", () => {
    const roles = {
      ...textColumn,
      renderer: {
        react: { __component: "Cell" },
        native: { format: "enumOption", keyPrefix: "roles." },
      },
    };
    expect(cellText(rowOf(["admin", "guest"]), roles, "de-DE", translate)).toBe(
      "Administrator, guest",
    );
  });

  test("a native i18nText reads the key from its own row field", () => {
    const title = {
      ...textColumn,
      field: "title",
      renderer: { react: {}, native: { format: "i18nText", field: "titleKey" } },
    };
    const titled: ListRowViewModel = {
      id: "1",
      values: { title: "slug", titleKey: "notify.label" },
    };
    expect(cellText(titled, title, "de-DE", translate)).toBe("Statusmeldung");
  });

  test("an i18nText key without translation shows the row's fallback field", () => {
    const title = {
      ...textColumn,
      field: "title",
      renderer: {
        react: {},
        native: { format: "i18nText", field: "titleKey", fallbackField: "titleFallback" },
      },
    };
    const untranslated: ListRowViewModel = {
      id: "1",
      values: { title: "slug", titleKey: "feature:notify.x.label", titleFallback: "x" },
    };
    expect(cellText(untranslated, title, "de-DE", translate)).toBe("x");
  });

  test("an impossible date in a text column stays as typed instead of throwing", () => {
    const text = "2024-13-45T99:99:99";
    expect(cellText(rowOf(text), textColumn, "de-DE", translate)).toBe(text);
    expect(timeText(rowOf(text), textColumn, "de-DE", translate, Date.now())).toBe(text);
  });
});

describe("timestamp formatter reuse", () => {
  test("a list of timestamp rows builds its date formatters once, not per row", () => {
    const started: ListColumnViewModel = {
      field: "startedAt",
      label: "Started",
      type: "timestamp",
      sortable: false,
    };
    const t = (key: string): string => key;
    const nowMs = Date.parse("2026-12-09T10:00:00Z");
    const formatSpy = spyOn(Intl, "DateTimeFormat");
    try {
      const texts = Array.from({ length: 20 }, (_, index) =>
        timeText(
          { id: String(index), values: { startedAt: `2026-11-${10 + (index % 9)}T08:00:00Z` } },
          started,
          "de-DE-x-reuse",
          t,
          nowMs,
        ),
      );
      expect(texts[0]).toBe("10.11.26");
      expect(formatSpy.mock.calls.length).toBeLessThanOrEqual(1);
    } finally {
      formatSpy.mockRestore();
    }
  });
});

describe("cellText with a column format", () => {
  const t = (key: string): string => key;
  const column = (
    renderer: ListColumnViewModel["renderer"],
    type = "text",
  ): ListColumnViewModel => ({
    field: "value",
    label: "Value",
    type,
    sortable: false,
    renderer,
  });

  test("a money format shows the amount, not the raw object", () => {
    const text = cellText(
      { id: "1", values: { value: { amount: 85000, currency: "EUR" } } },
      column({ format: "money" }),
      "en-US",
      t,
    );
    expect(text).toContain("850");
    expect(text).not.toContain("amount");
  });

  test("a date format uses the UI locale unless the spec names one", () => {
    const row = { id: "1", values: { value: "2021-03-01" } };
    expect(cellText(row, column({ format: "date" }), "de-DE", t)).toBe("01.03.2021");
    expect(cellText(row, column({ format: "date", locale: "en-US" }), "de-DE", t)).toBe(
      "03/01/2021",
    );
  });

  test("an empty value stays empty under a format", () => {
    expect(
      cellText({ id: "1", values: { value: null } }, column({ format: "money" }), "en-US", t),
    ).toBe("");
  });
});

describe("cellText of erased personal data", () => {
  test("is the translated word, not the stored marker", () => {
    const column: ListColumnViewModel = {
      field: "name",
      label: "Name",
      type: "text",
      sortable: false,
    };
    const erased: ListRowViewModel = { id: "1", values: { name: PII_ERASED_SENTINEL } };
    expect(cellText(erased, column, "en", (key) => key)).toBe("kumiko.pii.erased");
  });
});
