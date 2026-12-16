// secretMint reveal phase with a confirm step, rendered with the real web
// primitives: one screen form (scroll column + pinned footer), reveal content
// leading the code field, no card around or inside it.

import { describe, expect, test } from "bun:test";
import type {
  SecretMintScreenDefinition,
  TextFieldDef,
} from "@cosmicdrift/kumiko-framework/ui-types";
import { cleanup, fireEvent } from "@testing-library/react";
import type { ReactNode } from "react";
import { EmbeddedScreenProvider } from "../../context/embedded-screen-context.tsx";
import type { Dispatcher } from "../../headless/index.ts";
import type { FeatureSchema } from "../../index.ts";
import { DispatcherProvider, KumikoScreen, NavProvider } from "../../index.ts";
import { EmbeddedFormProvider } from "../primitives/index.tsx";
import { createMockDispatcher, render, screen, waitFor } from "./test-utils.tsx";

const mintScreen: SecretMintScreenDefinition = {
  id: "mint-token",
  type: "secretMint",
  handler: "shop:write:token:mint",
  fields: { label: { type: "text" } as TextFieldDef },
  layout: { sections: [{ title: "Mint", fields: ["label"] }] },
  reveal: { fields: [{ field: "token", label: "Token" }] },
  confirm: {
    handler: "shop:write:token:confirm",
    fields: { code: { type: "text" } as TextFieldDef },
    layout: { sections: [{ title: "Confirm", fields: ["code"] }] },
  },
};

const schema: FeatureSchema = { featureName: "shop", entities: {}, screens: [mintScreen] };

describe("KumikoScreen / secretMint reveal phase with confirm (web primitives)", () => {
  test("renders as one screen form: the reveal sits in the form column above the code field, without any card", async () => {
    const dispatcher: Dispatcher = createMockDispatcher({
      write: async () => ({
        isSuccess: true,
        data: { token: "kpat_secret" },
      }),
    });
    render(
      <DispatcherProvider dispatcher={dispatcher}>
        <KumikoScreen schema={schema} qn="shop:screen:mint-token" />
      </DispatcherProvider>,
    );

    fireEvent.change(screen.getByLabelText(/label/i), { target: { value: "My token" } });
    fireEvent.click(screen.getByTestId("render-edit-submit"));
    await waitFor(() => screen.getByTestId("kumiko-screen-secret-mint-reveal"));

    const forms = document.querySelectorAll("[data-testid=render-edit-form]");
    expect(forms.length).toBe(1);
    const scroll = screen.getByTestId("render-edit-form-scroll");
    const reveal = screen.getByTestId("kumiko-screen-secret-mint-reveal");
    const warning = screen.getByTestId("kumiko-screen-secret-mint-warning");
    const codeField = screen.getByLabelText(/code/i);
    expect(scroll.contains(reveal)).toBe(true);
    expect(scroll.contains(warning)).toBe(true);
    expect(reveal.compareDocumentPosition(codeField) & Node.DOCUMENT_POSITION_FOLLOWING).not.toBe(
      0,
    );
    expect(document.querySelector("[data-slot=card]")).toBeNull();
    screen.getByTestId("render-edit-submit");
  });
});

describe("KumikoScreen / secretMint reveal phase without confirm (web primitives)", () => {
  const { confirm: _confirm, ...withoutConfirm } = mintScreen;
  const plain: SecretMintScreenDefinition = {
    ...withoutConfirm,
    reveal: {
      title: "Token created",
      fields: [{ field: "token", label: "Token", description: "Treat it like a password" }],
    },
  };

  async function mint(wrap: (body: ReactNode) => ReactNode = (body) => body): Promise<HTMLElement> {
    render(
      <DispatcherProvider
        dispatcher={createMockDispatcher({
          write: async () => ({ isSuccess: true, data: { token: "kpat_secret" } }),
        })}
      >
        {wrap(
          <KumikoScreen schema={{ ...schema, screens: [plain] }} qn="shop:screen:mint-token" />,
        )}
      </DispatcherProvider>,
    );
    fireEvent.change(screen.getByLabelText(/label/i), { target: { value: "My token" } });
    fireEvent.click(screen.getByTestId("render-edit-submit"));
    return screen.findByTestId("kumiko-screen-secret-mint-reveal");
  }

  test("is laid out like the mint form: values in the form column, the closing button in the footer bar", async () => {
    const reveal = await mint();
    const column = screen.getByTestId("kumiko-screen-secret-mint-form-scroll");
    const footer = screen.getByTestId("kumiko-screen-secret-mint-form-actions");
    const done = screen.getByTestId("kumiko-screen-secret-mint-confirm");
    expect(column.contains(reveal)).toBe(true);
    expect(footer.contains(done)).toBe(true);
    expect(column.contains(done)).toBe(false);
    expect(reveal.textContent).toContain("Treat it like a password");
    expect(screen.getByTestId("kumiko-screen-secret-mint-card-title").textContent).toBe(
      "Token created",
    );
    expect(document.querySelector("[data-slot=card]")).toBeNull();
  });

  test("in a dashboard panel the panel's own title stands alone", async () => {
    await mint((body) => (
      <EmbeddedFormProvider>
        <EmbeddedScreenProvider>{body}</EmbeddedScreenProvider>
      </EmbeddedFormProvider>
    ));
    expect(screen.queryByTestId("kumiko-screen-secret-mint-card-title")).toBeNull();
  });
});

describe("KumikoScreen / secretMint submitStyle (web primitives)", () => {
  function mintButtonVariant(submitStyle: "secondary" | undefined): string | null {
    const styled: SecretMintScreenDefinition = {
      ...mintScreen,
      ...(submitStyle !== undefined && { submitStyle }),
    };
    render(
      <DispatcherProvider dispatcher={createMockDispatcher({})}>
        <KumikoScreen schema={{ ...schema, screens: [styled] }} qn="shop:screen:mint-token" />
      </DispatcherProvider>,
    );
    return screen.getByTestId("render-edit-submit").getAttribute("data-variant");
  }

  test("a secondary mint button renders the outline variant, the default stays primary", () => {
    expect(mintButtonVariant("secondary")).toBe("outline");
    cleanup();
    expect(mintButtonVariant(undefined)).toBe("default");
  });
});

describe("KumikoScreen / secretMint submitPrefilled (web primitives)", () => {
  const rotateScreen: SecretMintScreenDefinition = {
    id: "rotate-token",
    type: "secretMint",
    handler: "shop:write:token:rotate",
    fields: { id: { type: "text", required: true } as TextFieldDef },
    layout: { sections: [{ fields: [{ field: "id", visible: false }] }] },
    reveal: { fields: [{ field: "token", label: "Token" }] },
    urlPrefillFields: ["id"],
    submitPrefilled: true,
  };

  function renderRotate(
    definition: SecretMintScreenDefinition,
    searchParams: Record<string, string>,
  ) {
    const calls: unknown[] = [];
    const dispatcher: Dispatcher = createMockDispatcher({
      write: async (_type: string, payload: unknown) => {
        calls.push(payload);
        return { isSuccess: true, data: { token: "kpat_rotated" } };
      },
    });
    render(
      <DispatcherProvider dispatcher={dispatcher}>
        <NavProvider
          value={{
            route: { screenId: "shop:screen:rotate-token" },
            navigate: () => {},
            replace: () => {},
            hrefFor: () => "",
            searchParams,
            setSearchParams: () => {},
          }}
        >
          <KumikoScreen
            schema={{ featureName: "shop", entities: {}, screens: [definition] }}
            qn="shop:screen:rotate-token"
          />
        </NavProvider>
      </DispatcherProvider>,
    );
    return calls;
  }

  test("hidden prefilled field: no input, submit enabled at once, payload carries the value, reveal shows", async () => {
    const calls = renderRotate(rotateScreen, { id: "abc" });
    expect(screen.queryByLabelText(/^id$/i)).toBeNull();
    const submit = screen.getByTestId("render-edit-submit") as HTMLButtonElement;
    expect(submit.disabled).toBe(false);
    fireEvent.click(submit);
    await waitFor(() => screen.getByTestId("kumiko-screen-secret-mint-reveal"));
    expect(calls).toEqual([{ id: "abc" }]);
  });

  test("without the search param the hidden required field is empty: submit stays disabled", () => {
    renderRotate(rotateScreen, {});
    expect((screen.getByTestId("render-edit-submit") as HTMLButtonElement).disabled).toBe(true);
  });

  test("without submitPrefilled a prefilled-only form stays gated as unchanged", () => {
    renderRotate(
      { ...rotateScreen, layout: { sections: [{ fields: ["id"] }] }, submitPrefilled: false },
      { id: "abc" },
    );
    expect((screen.getByTestId("render-edit-submit") as HTMLButtonElement).disabled).toBe(true);
  });

  test("readOnly field shows the record and submits it without edits", async () => {
    const calls = renderRotate(
      {
        ...rotateScreen,
        layout: { sections: [{ fields: [{ field: "id", readOnly: true }] }] },
      },
      { id: "abc" },
    );
    screen.getByDisplayValue("abc");
    const submit = screen.getByTestId("render-edit-submit") as HTMLButtonElement;
    expect(submit.disabled).toBe(false);
    fireEvent.click(submit);
    await waitFor(() => screen.getByTestId("kumiko-screen-secret-mint-reveal"));
    expect(calls).toEqual([{ id: "abc" }]);
  });
});
