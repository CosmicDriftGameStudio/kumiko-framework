import { beforeAll, describe, expect, test } from "bun:test";
import { outcomeOf, userOfNewTenant } from "@cosmicdrift/kumiko-testing/helpers";
import { ConnectorQueries } from "../constants.ts";
import { connectorsSuite, MAX_SEARCH_NAMES } from "./connectors-stack.ts";

type Hit = { kind: "folder" | "file"; name: string; folderId: string | null; path: string };
type SearchAnswer = { rows: (Hit & { id: string; totalBytes: number })[]; truncated: boolean };

const { stack, pair } = connectorsSuite();

// Three folders and four files, only read: a test that changes the tree pairs its own device.
let office: Awaited<ReturnType<typeof pair>>;
beforeAll(async () => {
  office = await pair();
  await office.deliver("Rechnungen/2026/Angebot.bin", 20);
  await office.deliver("Rechnungen/2026/Rechnung-Meier.bin", 30);
  await office.deliver("Lieferscheine/LS-4471.bin", 15);
  await office.deliver("readme.bin", 12);
});

describe("file tree", () => {
  const summary = ({ rows }: Awaited<ReturnType<typeof office.view>>) =>
    rows.map((row) => [row.kind, row.name, row.fileCount, row.totalBytes]);
  const labels = ({ breadcrumb }: Awaited<ReturnType<typeof office.view>>) =>
    breadcrumb.map(({ label }) => label);

  test("the root lists the device with its totals", async () => {
    const { connectorId } = office;
    const root = await office.view({});
    expect(root.usedBytes).toBe(77);
    expect(root.rows).toEqual([
      {
        id: connectorId,
        kind: "device",
        name: "Office server",
        connectorId,
        folderId: null,
        fileCount: 4,
        totalBytes: 77,
        receivedAt: null,
        deleting: false,
      },
    ]);
  });

  test("the device shows two folders with counted subtrees and its own file", async () => {
    const device = await office.view();
    expect(labels(device)).toEqual(["Office server"]);
    expect(summary(device)).toEqual([
      ["folder", "Lieferscheine", 1, 15],
      ["folder", "Rechnungen", 2, 50],
      ["file", "readme.bin", null, 12],
    ]);
  });

  test("a folder shows its files, subfolders and the path to it", async () => {
    const { connectorId } = office;
    const { folderId } = await office.folder("Rechnungen");
    const inside = await office.view({ connectorId, folderId: folderId ?? "" });
    expect(labels(inside)).toEqual(["Office server", "Rechnungen"]);
    expect(summary(inside)).toEqual([["folder", "2026", 2, 50]]);
    expect(inside.rows[0]?.receivedAt).toBeNull();

    const year = await office.view({ connectorId, folderId: inside.rows[0]?.folderId ?? "" });
    expect(year.rows.map(({ name }) => name)).toEqual(["Angebot.bin", "Rechnung-Meier.bin"]);
    for (const { receivedAt } of year.rows) expect(Date.parse(receivedAt ?? "")).not.toBeNaN();
  });

  test("another tenant sees nothing and cannot open the device", async () => {
    const outsider = userOfNewTenant();
    const root = await stack.http.queryOk(ConnectorQueries.inboundFolder, {}, outsider);
    expect(root).toMatchObject({ rows: [], usedBytes: 0 });
    const position = { connectorId: office.connectorId };
    const refused = await stack.http.query(ConnectorQueries.inboundFolder, position, outsider);
    expect(await outcomeOf(refused)).toBe("404 connector_not_found");
  });

  test("parallel uploads into a new folder create it once", async () => {
    const device = await pair();
    await Promise.all([1, 2, 3, 4].map((n) => device.deliver(`Neu/Unter/f${n}.bin`)));
    const folders = await device.storedFolders();
    expect(folders).toHaveLength(2);
    expect(folders.filter(({ parentId }) => parentId === null)).toHaveLength(1);
  });

  test("folders stay before files and size sorts in the database", async () => {
    const device = await pair();
    await device.deliver("Sorted/small.bin", 10);
    await device.deliver("Sorted/large.bin", 90);
    await device.deliver("Sorted/medium.bin", 50);
    await device.deliver("smaller-than-the-folder.bin", 11);
    const { connectorId } = device;
    const { id: folderId } = await device.folder("Sorted");
    const bySize = { connectorId, sort: "size" };
    const inside = await device.view({ ...bySize, folderId, sortDirection: "desc" });
    expect(inside.rows.map(({ name }) => name)).toEqual(["large.bin", "medium.bin", "small.bin"]);
    const root = await device.view({ ...bySize, sortDirection: "asc" });
    expect(root.rows.map(({ kind }) => kind)).toEqual(["folder", "file"]);
  });
});

describe("file search", () => {
  const search = (
    term: string,
    { user = office.admin, ...scope }: { user?: typeof office.admin; folderId?: string } = {},
  ) => {
    const connectorId = scope.folderId === undefined ? undefined : office.connectorId;
    const payload = { term, connectorId, ...scope };
    return stack.http.queryOk<SearchAnswer>(ConnectorQueries.inboundSearch, payload, user);
  };
  const namesOf = ({ rows }: SearchAnswer) => rows.map(({ name }) => name).sort();

  test("finds part of a name in any case, with the path of a file in a subfolder", async () => {
    expect(await search("MEIER")).toEqual({
      truncated: false,
      rows: [
        expect.objectContaining({
          kind: "file",
          name: "Rechnung-Meier.bin",
          path: "Office server / Rechnungen / 2026",
          totalBytes: 30,
        }),
      ],
    });
  });

  test("finds folders too, and a hit opens its own folder", async () => {
    const { id } = await office.folder("Rechnungen");
    const found = await search("rechnungen");
    expect(found.rows).toEqual([
      expect.objectContaining({
        id,
        kind: "folder",
        name: "Rechnungen",
        path: "Office server",
        folderId: id,
      }),
    ]);
  });

  test("below a folder it finds only what sits in that folder's subtree", async () => {
    const everywhere = ["Angebot.bin", "LS-4471.bin", "Rechnung-Meier.bin", "readme.bin"];
    expect(namesOf(await search(".bin"))).toEqual(everywhere);
    const { id: folderId } = await office.folder("Lieferscheine");
    expect(namesOf(await search(".bin", { folderId }))).toEqual(["LS-4471.bin"]);
  });

  test("a folder being deleted and its files are left out", async () => {
    const device = await pair();
    await device.deliver("Kept/kept.bin");
    await device.deliver("Doomed/doomed.bin");
    const { admin: user } = device;
    expect(namesOf(await search("doomed", { user }))).toEqual(["Doomed", "doomed.bin"]);
    await device.deleteFolder("Doomed");
    expect((await search("doomed", { user })).rows).toEqual([]);
    expect(namesOf(await search(".bin", { user }))).toEqual(["kept.bin"]);
  });

  test("another tenant sees nothing", async () => {
    expect((await search(".bin", { user: userOfNewTenant() })).rows).toEqual([]);
  });

  test("a term shorter than two characters is rejected", async () => {
    const tooShort = { term: "a" };
    const refused = await stack.http.query(ConnectorQueries.inboundSearch, tooShort, office.admin);
    expect(await outcomeOf(refused)).toBe("400 validation_error");
  });

  test("stops at the name limit and says so", async () => {
    const device = await pair();
    await device.deliver(`${"deeper/".repeat(MAX_SEARCH_NAMES)}last.bin`);
    expect((await search("last", { user: device.admin })).truncated).toBe(true);
  });
});
