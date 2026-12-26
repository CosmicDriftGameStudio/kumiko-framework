// A multiSelect field on an actionForm: `optionsQuery` loads its options, `optionsAvailabilityQuery`
// takes static options out of the choice.

import { describe, expect, test } from "bun:test";
import type { MultiSelectFieldDef } from "@cosmicdrift/kumiko-types/fields";
import { failure, showForm, submit } from "./_action-form-stage.tsx";
import { pick, picker } from "./_picker-stage.tsx";
import { type Answer, click, fireEvent, screen, waitFor } from "./test-utils.tsx";

const checkbox = (name: string | RegExp) =>
  screen.findByRole<HTMLButtonElement>("checkbox", { name });
const offered = (...options: string[]) =>
  options.filter((option) => screen.queryByText(option) !== null);

describe("multiSelect optionsQuery", () => {
  const SCOPES_QUERY = "demo:query:scope-candidates";
  const rowsOf: Answer = ({ kind }) => {
    if (kind === "admin") {
      return [
        { value: "lease-1", label: "Lease 1", hint: "Signed", aside: "9 €" },
        { value: "lease-2", label: "Lease 2", disabled: true, hint: "Needs approval" },
      ];
    }
    const second = kind === "owner" ? "3" : "2";
    return ["1", second].map((id) => ({ value: `lease-${id}`, label: `Lease ${id}` }));
  };

  async function showGrant(kind: string) {
    const view = showForm(
      {
        fields: {
          kind: { type: "select", options: ["staff", "owner", "admin"], display: "dropdown" },
          scopes: {
            type: "multiSelect",
            options: [],
            display: "checkboxes",
            optionsQuery: SCOPES_QUERY,
            optionsQueryPayload: { kind: { field: "kind" }, portal: "tenant" },
          },
        },
      },
      { answers: { [SCOPES_QUERY]: rowsOf } },
    );
    await pick("kind", kind);
    const isAskedFor = (asked: string) =>
      waitFor(() =>
        expect(view.queries.at(-1)).toEqual({
          type: SCOPES_QUERY,
          payload: { kind: asked, portal: "tenant" },
        }),
      );
    await isAskedFor(kind);
    return { ...view, isAskedFor };
  }

  test("lists the returned rows as checkboxes and writes the checked values", async () => {
    const { dispatcher } = await showGrant("staff");
    await click(await checkbox("Lease 1"));
    await click(await checkbox("Lease 2"));
    await submit();
    expect(dispatcher.sent).toEqual([
      { type: "demo:write:submit", payload: { kind: "staff", scopes: ["lease-1", "lease-2"] } },
    ]);
  });

  test("a row's hint is its description, a disabled row is locked, aside not shown", async () => {
    await showGrant("admin");
    expect((await checkbox(/Lease 1/)).disabled).toBe(false);
    expect((await checkbox(/Lease 2/)).disabled).toBe(true);
    expect(offered("Signed", "Needs approval", "9 €")).toEqual(["Signed", "Needs approval"]);
  });

  test("changing the sibling reloads and drops values the new rows no longer contain", async () => {
    const { sent, isAskedFor } = await showGrant("staff");
    await click(await checkbox("Lease 1"));
    await click(await checkbox("Lease 2"));

    await pick("kind", "owner");
    await isAskedFor("owner");
    await checkbox("Lease 3");
    expect(offered("Lease 1", "Lease 2", "Lease 3")).toEqual(["Lease 1", "Lease 3"]);
    await submit();
    expect(sent()).toEqual([{ kind: "owner", scopes: ["lease-1"] }]);
  });
});

describe("optionsQuery that fails", () => {
  const ITEMS_QUERY = "demo:query:items";

  test.each([
    ["multiSelect", "grouped"],
    ["multiSelect", "checkboxes"],
  ] as const)("%s %s says why and loads the options on retry", async (type, display) => {
    let asked = 0;
    showForm(
      { fields: { items: { type, options: [], display, optionsQuery: ITEMS_QUERY } } },
      {
        answers: {
          [ITEMS_QUERY]: () => {
            asked += 1;
            return asked === 1
              ? failure("Options are gone")
              : [
                  { value: "fruit", label: "Fruit" },
                  { value: "apple", label: "Apple", parent: "fruit" },
                ];
          },
        },
      },
    );
    await screen.findByTestId("kumiko-screen-error");
    await click(await screen.findByTestId("kumiko-screen-retry"));
    await checkbox(display === "grouped" ? "Fruit" : "Apple");
    expect(screen.queryByTestId("kumiko-screen-error")).toBeNull();
  });
});

describe("multiSelect display grouped", () => {
  const ITEMS_QUERY = "demo:query:items";
  const showItems = () =>
    showForm(
      {
        fields: {
          items: {
            type: "multiSelect",
            options: [],
            display: "grouped",
            optionsQuery: ITEMS_QUERY,
          },
        },
        urlPrefillFields: ["items"],
      },
      {
        params: { items: "apple" },
        answers: {
          [ITEMS_QUERY]: [
            { value: "fruit", label: "Fruit" },
            { value: "apple", label: "Apple", parent: "fruit" },
            { value: "pear", label: "Pear", parent: "fruit" },
          ],
        },
      },
    );

  test("a partly chosen group stands open once the options arrive", async () => {
    showItems();
    await checkbox("Pear");
  });

  test("Enter in the search does not send the form", async () => {
    const { sent } = showItems();
    const search = await screen.findByRole("searchbox");
    expect(fireEvent.keyDown(search, { key: "Enter" })).toBe(false);
    expect(sent()).toEqual([]);
  });
});

// The write path enforces the rule, so until the result arrives every static option is offered.
describe("multiSelect optionsAvailabilityQuery", () => {
  const AVAILABILITY_QUERY = "demo:query:role-availability";
  const ROLES = ["User", "Admin", "TenantAdmin"];
  const availability = [
    { value: "User", disabled: false },
    { value: "Admin", disabled: false },
    { value: "TenantAdmin", disabled: true, hint: "ignored for multiSelect" },
  ];

  type RolesSetup = {
    readonly answer?: Answer;
    readonly display?: MultiSelectFieldDef["display"];
    readonly readOnly?: boolean;
    readonly prefilled?: string;
  };
  const showRoles = ({ answer = availability, readOnly, prefilled, ...field }: RolesSetup) =>
    showForm(
      {
        fields: {
          roles: {
            type: "multiSelect",
            options: ROLES,
            optionsAvailabilityQuery: AVAILABILITY_QUERY,
            ...field,
          },
        },
        layout: { sections: [{ fields: [{ field: "roles", readOnly }] }] },
        urlPrefillFields: ["roles"],
      },
      {
        ...(prefilled !== undefined && { params: { roles: prefilled } }),
        answers: { [AVAILABILITY_QUERY]: answer },
      },
    );

  test("the combobox drops the disabled option once the query answered", async () => {
    showRoles({});
    await click(picker("roles"));
    await waitFor(() => expect(offered(...ROLES)).toEqual(["User", "Admin"]));
  });

  test("the checkbox grid drops it too", async () => {
    showRoles({ display: "checkboxes" });
    await waitFor(() => expect(offered(...ROLES)).toEqual(["User", "Admin"]));
  });

  test("a failing query leaves every static option", async () => {
    const { queries } = showRoles({ display: "checkboxes", answer: failure("boom") });
    await waitFor(() => expect(queries.map(({ type }) => type)).toEqual([AVAILABILITY_QUERY]));
    expect(offered(...ROLES)).toEqual(ROLES);
  });

  test("a prefilled value on a disabled option stays listed, disabled", async () => {
    showRoles({ display: "checkboxes", prefilled: "User,TenantAdmin" });
    const held = await checkbox("TenantAdmin");
    await waitFor(() => expect(held.disabled).toBe(true));
    expect(held.getAttribute("aria-checked")).toBe("true");
    expect(offered(...ROLES)).toEqual(ROLES);
  });

  test("a readOnly field never queries availability", async () => {
    const { queries } = showRoles({ display: "checkboxes", readOnly: true });
    await screen.findByTestId("field-value-roles");
    expect(queries).toEqual([]);
  });
});
