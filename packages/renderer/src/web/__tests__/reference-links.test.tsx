// A reference shown as text links to the detail page of the referenced record, or to its file when
// that record holds exactly one.

import { afterEach, beforeEach, describe, expect, mock, test } from "bun:test";
import { render as renderBare } from "@testing-library/react";
import type { ReactNode } from "react";
import { NavOverrideProvider } from "../../app/nav.tsx";
import {
  AppFeaturesProvider,
  createStaticLocaleResolver,
  DispatcherProvider,
  type FeatureSchema,
  formatPath,
  kumikoDefaultTranslations,
  LocaleProvider,
  PrimitivesProvider,
  RenderEdit,
  resolveTarget,
  UserRolesProvider,
} from "../../index.ts";
import { createStubNav } from "../../testing.ts";
import { clearFileMetaCache } from "../primitives/file-thumbnail.tsx";
import { defaultPrimitives } from "../primitives/index.tsx";
import { editScreen, entityWith } from "./_render-edit-stage.tsx";
import { cellOf, type ListOptions, mountList } from "./_render-list-stage.tsx";
import { act, createMockDispatcher, fireEvent, screen, waitFor } from "./test-utils.tsx";

type Row = Readonly<Record<string, unknown>>;
type Setup = {
  readonly features?: readonly FeatureSchema[];
  readonly roles?: readonly string[];
  readonly withNav?: boolean;
  /** What the lookup query of the referenced entity returns. */
  readonly records?: readonly Row[];
};

const ownerDetail = (access?: { roles: string[] }) =>
  ({
    featureName: "people",
    entities: {},
    screens: [{ id: "owner-detail", type: "projectionDetail", detailFor: "owner", access }],
  }) as unknown as FeatureSchema;
const NO_DETAIL: FeatureSchema = { featureName: "people", entities: {}, screens: [] };
const ADMIN_ONLY = ownerDetail({ roles: ["Admin"] });

function linkFrame({ features = [ownerDetail()], roles = [], withNav = true, records }: Setup) {
  const navigate = mock();
  const nav = createStubNav({
    navigate,
    hrefFor: (target) => formatPath(resolveTarget(features, target)),
  });
  const dispatcher = createMockDispatcher({
    query: async () => ({ isSuccess: true, data: { rows: records ?? [] } }),
  });
  const frame = (ui: ReactNode) => (
    <PrimitivesProvider value={defaultPrimitives}>
      <DispatcherProvider dispatcher={dispatcher}>
        <AppFeaturesProvider features={features}>
          <UserRolesProvider roles={roles}>
            {withNav ? <NavOverrideProvider value={nav}>{ui}</NavOverrideProvider> : ui}
          </UserRolesProvider>
        </AppFeaturesProvider>
      </DispatcherProvider>
    </PrimitivesProvider>
  );
  return { navigate, frame };
}

const linksIn = (element: Element) =>
  [...element.querySelectorAll("a")].map((a) => [a.textContent, a.getAttribute("href")]);

const reference = (labelField: string, extra: object = {}) => ({
  type: "reference",
  entity: "owner",
  labelField,
  ...extra,
});
const owner = reference("displayName");
const guests = reference("displayName", { multiple: true });
const ADA = { id: "o-1", displayName: "Ada" };
const ADA_LINK = ["Ada", "/owner-detail/o-1"];

const cases: readonly [string, Setup, string[][]][] = [
  ["a detail screen gives a link", {}, [ADA_LINK]],
  ["no link without a detail screen of the entity", { features: [NO_DETAIL] }, []],
  ["no link without the role", { features: [ADMIN_ONLY], roles: ["User"] }, []],
  ["the role grants the link", { features: [ADMIN_ONLY], roles: ["Admin"] }, [ADA_LINK]],
  ["no link without a nav provider", { withNav: false }, []],
  ["no link without a feature list, where hrefFor throws", { features: [] }, []],
];

describe("reference column", () => {
  const rex = { id: "r1", name: "Rex", owner: "o-1", _refs: { owner: ADA } };

  async function showCell(row: Row, options: ListOptions = {}, setup: Setup = {}) {
    const { navigate, frame } = linkFrame(setup);
    mountList({
      featureName: "people",
      fields: { name: { type: "text" }, owner },
      rows: [{ ...rex, ...row }],
      into: renderBare,
      around: frame,
      ...options,
    });
    await act(async () => {});
    return { navigate, cell: cellOf("r1", "owner") };
  }

  test.each(cases)("%s", async (_name, setup, links) => {
    const { cell } = await showCell({}, {}, setup);
    expect(cell.textContent).toBe("Ada");
    expect(linksIn(cell)).toEqual(links);
  });

  test.each([
    ["a plain click navigates in-app", {}, 1],
    ["a modified click keeps the browser default", { ctrlKey: true }, 0],
  ])("%s, the row click stays silent", async (_name, keys, navigations) => {
    const onRowClick = mock();
    const { navigate } = await showCell({}, { onRowClick });
    fireEvent.click(screen.getByRole("link", { name: "Ada" }), keys);
    expect(navigate).toHaveBeenCalledTimes(navigations);
    expect(onRowClick).not.toHaveBeenCalled();
  });

  test("the first cell of a clickable row stays text, a link would nest in its button", async () => {
    const { cell } = await showCell({}, { columns: ["owner", "name"], onRowClick: mock() });
    expect(linksIn(cell)).toEqual([]);
  });

  test.each([
    ["an id the user cannot resolve", { owner: "o-2", _refs: undefined }],
    ["a null _refs entry", { owner: "o-2", _refs: { owner: null } }],
  ])("%s stays text", async (_name, row) => {
    const { cell } = await showCell(row);
    await waitFor(() => expect(cell.textContent).toBe("o-2"));
    expect(linksIn(cell)).toEqual([]);
  });

  test("a money label resolved by the lookup query shows the formatted amount", async () => {
    const { cell } = await showCell(
      { _refs: undefined },
      { fields: { name: { type: "text" }, owner: reference("price") } },
      { records: [{ id: "o-1", price: { amount: 1890000, currency: "EUR" } }] },
    );
    await waitFor(() => expect(cell.textContent).toBe("€18,900.00"));
  });

  test("multiple: each resolved entry links, an unresolved one stays text", async () => {
    const { cell } = await showCell(
      { owner: ["o-1", "o-2"], _refs: { owner: [ADA] } },
      { fields: { name: { type: "text" }, owner: guests } },
    );
    expect(cell.textContent).toBe("Ada, o-2");
    expect(linksIn(cell)).toEqual([ADA_LINK]);
  });
});

describe("read-only reference field", () => {
  async function showField(initial: Row, shown: string, setup: Setup = {}) {
    const [field = ""] = Object.keys(initial);
    renderBare(
      linkFrame({ records: [ADA, { id: "o-2", displayName: "Grace" }], ...setup }).frame(
        <LocaleProvider
          resolver={createStaticLocaleResolver()}
          fallbackBundles={[kumikoDefaultTranslations]}
        >
          <RenderEdit
            screen={editScreen({ sections: [{ fields: [{ field, readOnly: true }] }] })}
            entity={entityWith({ owner, guests })}
            featureName="people"
            initial={initial}
            customSubmit={async () => ({
              isSuccess: true,
              validationBlocked: false,
              data: undefined,
            })}
            valueDisplay="text"
          />
        </LocaleProvider>,
      ),
    );
    const value = screen.getByTestId(`field-value-${field}`);
    await waitFor(() => expect(value.textContent).toBe(shown));
    return linksIn(value);
  }

  test.each(cases)("%s", async (_name, setup, links) => {
    expect(await showField({ owner: "o-1" }, "Ada", setup)).toEqual(links);
  });

  test("a multi-reference renders one link per resolved label", async () => {
    const links = await showField({ guests: ["o-1", "o-2", "gone"] }, "Ada, Grace, gone");
    expect(links).toEqual([ADA_LINK, ["Grace", "/owner-detail/o-2"]]);
  });

  test("an unresolved id stays text", async () => {
    expect(await showField({ owner: "gone" }, "gone")).toEqual([]);
  });
});

describe("reference column to an entity with one file field", () => {
  const FILE_ID = "bbbbbbbb-3333-4444-8555-666666666666";
  const DOCUMENT_ID = "cccccccc-4444-4555-8666-777777777777";
  const LABEL = "Offer Miller";
  const filed = { id: DOCUMENT_ID, title: LABEL, file: FILE_ID };
  const realFetch = globalThis.fetch;

  beforeEach(() => {
    clearFileMetaCache();
    const files = [{ id: FILE_ID, fileName: "offer.pdf", mimeType: "application/pdf", size: 1 }];
    globalThis.fetch = mock(async () => Response.json({ files })) as unknown as typeof fetch;
  });
  afterEach(() => {
    globalThis.fetch = realFetch;
  });

  async function showReceipt(record: Row, fileFields: Record<string, string> = { file: "file" }) {
    const types = Object.entries({ title: "text", ...fileFields });
    const documents = {
      featureName: "documents",
      entities: {
        "filed-document": entityWith(
          Object.fromEntries(types.map(([name, type]) => [name, { type }])),
        ),
      },
      screens: [],
    };
    const { frame } = linkFrame({ features: [documents], records: [record] });
    mountList({
      featureName: "offers",
      fields: {
        name: { type: "text" },
        receipt: { type: "reference", entity: "documents:filed-document", labelField: "title" },
      },
      rows: [{ id: "o1", name: "Roof", receipt: DOCUMENT_ID }],
      around: frame,
    });
    const cell = cellOf("o1", "receipt");
    await waitFor(() => expect(cell.textContent).toContain(LABEL));
    return cell;
  }

  test("links the file under the reference label and offers the drawer view for a PDF", async () => {
    const cell = await showReceipt(filed);
    expect(linksIn(cell)).toEqual([[LABEL, `/api/files/${FILE_ID}`]]);
    expect(cell.querySelector("a")?.getAttribute("aria-label")).toBe(`Download: ${LABEL}`);
    await screen.findByTestId(`file-view-${FILE_ID}`);
  });

  test.each<[string, Row, Record<string, string>?]>([
    ["the referenced record has no file", { ...filed, file: null }, undefined],
    // The list query leaves out a field the caller may not read.
    ["the caller may not read the file field", { id: DOCUMENT_ID, title: LABEL }, undefined],
    ["the file value is not a FileRef id", { ...filed, file: true }, undefined],
    ["the target has two file fields", filed, { file: "file", copy: "file" }],
    ["the target has a multi-file field", filed, { file: "files" }],
    ["a multi-file field sits beside the file", filed, { file: "file", extras: "files" }],
  ])("stays text when %s", async (_name, record, fileFields) => {
    const cell = await showReceipt(record, fileFields);
    expect(cell.textContent).toBe(LABEL);
    expect(linksIn(cell)).toEqual([]);
  });
});
