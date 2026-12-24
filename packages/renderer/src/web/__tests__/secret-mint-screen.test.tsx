// secretMint on the real web primitives: one screen form (scroll column plus pinned footer) in both
// phases, no card around or inside it.
import { describe, expect, test } from "bun:test";
import type { SecretMintScreenDefinition } from "@cosmicdrift/kumiko-framework/ui-types";
import { EmbeddedScreenProvider } from "../../context/embedded-screen-context.tsx";
import { EmbeddedFormProvider } from "../primitives/index.tsx";
import { submitButton } from "./_render-edit-stage.tsx";
import {
  fireEvent,
  type MountScreenOptions,
  mountScreen,
  precedes,
  screen,
} from "./test-utils.tsx";

const mintScreen: SecretMintScreenDefinition = {
  id: "mint-token",
  type: "secretMint",
  handler: "app:write:token:mint",
  fields: { label: { type: "text" } },
  layout: { sections: [{ title: "Mint", fields: ["label"] }] },
  reveal: {
    title: "Token created",
    fields: [{ field: "token", label: "Token", description: "Treat it like a password" }],
  },
};

const show = (definition: SecretMintScreenDefinition, options: MountScreenOptions = {}) =>
  mountScreen(definition, {
    server: { write: async () => ({ isSuccess: true, data: { token: "kpat_secret" } }) },
    ...options,
  });

const part = (name: string) => screen.getByTestId(`kumiko-screen-secret-mint-${name}`);
const findReveal = () => screen.findByTestId("kumiko-screen-secret-mint-reveal");

describe("secretMint reveal phase", () => {
  async function mint(extra: Partial<SecretMintScreenDefinition>, options?: MountScreenOptions) {
    show({ ...mintScreen, ...extra }, options);
    fireEvent.change(screen.getByLabelText(/label/i), { target: { value: "My token" } });
    fireEvent.click(submitButton());
    return findReveal();
  }

  test("with confirm it is one form: the reveal sits in its column above the code field", async () => {
    const reveal = await mint({
      confirm: {
        handler: "app:write:token:confirm",
        fields: { code: { type: "text" } },
        layout: { sections: [{ title: "Confirm", fields: ["code"] }] },
      },
    });
    expect(screen.getAllByTestId("render-edit-form")).toHaveLength(1);
    const scroll = screen.getByTestId("render-edit-form-scroll");
    expect(scroll.contains(reveal)).toBe(true);
    expect(scroll.contains(part("warning"))).toBe(true);
    expect(precedes(reveal, screen.getByLabelText(/code/i))).toBe(true);
    expect(document.querySelector("[data-slot=card]")).toBeNull();
    submitButton();
  });

  test("without confirm: values in the form column, the closing button in the footer", async () => {
    const reveal = await mint({});
    const done = part("confirm");
    expect(part("form-scroll").contains(reveal)).toBe(true);
    expect(part("form-scroll").contains(done)).toBe(false);
    expect(part("form-actions").contains(done)).toBe(true);
    expect(reveal.textContent).toContain("Treat it like a password");
    expect(part("card-title").textContent).toBe("Token created");
    expect(document.querySelector("[data-slot=card]")).toBeNull();
  });

  test("in a dashboard panel the panel's own title stands alone", async () => {
    await mint(
      {},
      {
        frame: (view) => (
          <EmbeddedFormProvider>
            <EmbeddedScreenProvider>{view}</EmbeddedScreenProvider>
          </EmbeddedFormProvider>
        ),
      },
    );
    expect(screen.queryByTestId("kumiko-screen-secret-mint-card-title")).toBeNull();
  });
});

test.each([
  ["outline", { submitStyle: "secondary" as const }],
  ["default", {}],
])("the mint button renders the %s variant", (variant, style) => {
  show({ ...mintScreen, ...style });
  expect(submitButton().getAttribute("data-variant")).toBe(variant);
});

describe("secretMint submitPrefilled", () => {
  type FieldSpec = { readonly field: string; readonly visible?: false; readonly readOnly?: true };
  const showRotate = (
    id: FieldSpec,
    searchParams: Record<string, string>,
    submitPrefilled = true,
  ) =>
    show(
      {
        ...mintScreen,
        fields: { id: { type: "text", required: true } },
        layout: { sections: [{ fields: [id] }] },
        urlPrefillFields: ["id"],
        submitPrefilled,
      },
      { nav: { searchParams } },
    );
  const hidden: FieldSpec = { field: "id", visible: false };

  test.each<[string, FieldSpec, number]>([
    ["a hidden field shows no input", hidden, 0],
    ["a readOnly field shows the record", { field: "id", readOnly: true }, 1],
  ])("%s; it is submitted without edits", async (_name, id, shownInputs) => {
    const { dispatcher } = showRotate(id, { id: "abc" });
    expect(screen.queryAllByDisplayValue("abc")).toHaveLength(shownInputs);
    expect(screen.queryAllByTestId("field-id")).toHaveLength(shownInputs);
    expect(submitButton().disabled).toBe(false);
    fireEvent.click(submitButton());
    await findReveal();
    expect(dispatcher.sent.map((write) => write.payload)).toEqual([{ id: "abc" }]);
  });

  test.each<[string, FieldSpec, Record<string, string>, boolean]>([
    ["the hidden required field got no search param", hidden, {}, true],
    ["a form that is only prefilled counts as unchanged", { field: "id" }, { id: "abc" }, false],
  ])("submit stays disabled: %s", (_name, id, searchParams, submitPrefilled) => {
    showRotate(id, searchParams, submitPrefilled);
    expect(submitButton().disabled).toBe(true);
  });
});
