import { afterEach, describe, expect, mock, test } from "bun:test";
// mock.module replaces imports for all consumers — static imports
// before mock.module still see the mocked version because Bun
// intercepts at the loader level. useShellUser is a mock object here.
import { useShellUser } from "@cosmicdrift/kumiko-bundled-features/auth-email-password/web";
import {
  createStaticLocaleResolver,
  kumikoDefaultTranslations,
  LocaleProvider,
  PrimitivesProvider,
} from "@cosmicdrift/kumiko-renderer";
import { defaultPrimitives } from "@cosmicdrift/kumiko-renderer/web";
import { mockModuleForFile } from "@cosmicdrift/kumiko-testing/helpers/mock-module";
import { act, fireEvent, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { textBlocksClient } from "../client-plugin.tsx";
import { defaultTranslations } from "../i18n.ts";

const LOADED_RESULT = {
  data: {
    slug: "imprint",
    locale: "de",
    title: "Impressum",
    content: "Inhalt",
    contentFormat: "plain",
    folder: "legal",
  },
  loading: false,
  error: null,
  refetch: mock(),
};
let queryResult: typeof LOADED_RESULT & { data: { codeManaged?: boolean } } = LOADED_RESULT;

mockModuleForFile(
  "@cosmicdrift/kumiko-bundled-features/auth-email-password/web",
  await import("@cosmicdrift/kumiko-bundled-features/auth-email-password/web"),
  {
    useShellUser: mock(),
  },
);

mockModuleForFile("@cosmicdrift/kumiko-renderer", await import("@cosmicdrift/kumiko-renderer"), {
  useDispatcher: mock(),
  // Stable result object like the real hook: a fresh one per render would re-run the editor's
  // load sync and overwrite what the test typed.
  useQuery: mock(() => queryResult),
});

const { useDispatcher } = await import("@cosmicdrift/kumiko-renderer");

const TARGET = {
  featureId: "template-resolver",
  action: "edit",
  args: { slug: "imprint", locale: "de" },
} as const;

function saveButton(): HTMLElement {
  return screen.getByTestId("editor-save");
}

function editTitle(title: string): void {
  fireEvent.change(screen.getByLabelText(/title/i), { target: { value: title } });
}

const localeResolver = createStaticLocaleResolver({ locale: "en" });

function Wrapper({ children }: { readonly children: ReactNode }): ReactNode {
  return (
    <LocaleProvider
      resolver={localeResolver}
      fallbackBundles={[kumikoDefaultTranslations, defaultTranslations]}
    >
      <PrimitivesProvider value={defaultPrimitives}>{children}</PrimitivesProvider>
    </LocaleProvider>
  );
}

function renderEditorAs(roles: readonly string[] | undefined): void {
  const user = roles === undefined ? undefined : { id: "u1", roles };
  // biome-ignore lint/suspicious/noExplicitAny: Bun mock function
  (useShellUser as any).mockReturnValue(user);
  const Editor = textBlocksClient().resolvers?.["template-resolver:edit"];
  if (!Editor) throw new Error("Editor not registered");
  render(<Editor target={TARGET} onClose={() => {}} />, { wrapper: Wrapper });
}

describe("TextContentEditor — role-based write-access", () => {
  test.each<[string, string]>([
    ["TenantAdmin sieht Save-Button + editable inputs", "TenantAdmin"],
    ["SystemAdmin sieht Save-Button (alternative write-role)", "SystemAdmin"],
  ])("%s", (_name, role) => {
    renderEditorAs([role]);

    expect(saveButton().hasAttribute("disabled")).toBe(true);
    editTitle("Impressum neu");
    expect(saveButton().hasAttribute("disabled")).toBe(false);
    expect(screen.queryByText(/Read-only/)).toBeNull();
  });

  test.each<[string, string[] | undefined]>([
    ["editor role sees the read-only banner and no save button", ["Editor"]],
    [
      "Admin role (publicstatus convention, without TenantAdmin dual tag) sees Read-only banner",
      ["Admin"],
    ],
    ["Logged-out (useShellUser=undefined) sieht Read-only-Banner", undefined],
  ])("%s", (_name, roles) => {
    renderEditorAs(roles);

    screen.getByText(/Read-only/);
    expect(saveButton().hasAttribute("disabled")).toBe(true);
  });
});

describe("TextContentEditor — centrally maintained block", () => {
  afterEach(() => {
    queryResult = LOADED_RESULT;
  });

  test("says why it is locked instead of asking to edit, even for a role that may write", () => {
    queryResult = { ...LOADED_RESULT, data: { ...LOADED_RESULT.data, codeManaged: true } };
    renderEditorAs(["TenantAdmin"]);

    screen.getByText(/maintained centrally/);
    expect(screen.queryByText(/Edit the title and the content/)).toBeNull();
    expect(screen.queryByText(/Read-only/)).toBeNull();
    expect(screen.queryByTestId("editor-save")).toBeNull();
  });
});

describe("TextContentEditor — en locale", () => {
  test("TenantAdmin sees English labels instead of hardcoded German", () => {
    renderEditorAs(["TenantAdmin"]);

    expect(saveButton().textContent).toBe("Save");
    screen.getByLabelText(/title/i);
    screen.getByLabelText(/content/i);
  });
});

describe("TextContentEditor — handleSave", () => {
  test.each<[string, "folder" | "contentFormat", string]>([
    ["passes the loaded folder through unchanged to the write payload", "folder", "legal"],
    // TARGET has no collectionId, so without the loaded entry's format the write schema would
    // silently default to "markdown".
    [
      "sends the loaded contentFormat unchanged instead of defaulting it to markdown",
      "contentFormat",
      "plain",
    ],
  ])("%s", async (_name, field, expected) => {
    const write = mock(() => Promise.resolve({ isSuccess: true, data: { isNew: false } }));
    // biome-ignore lint/suspicious/noExplicitAny: Bun mock function
    (useDispatcher as any).mockReturnValue({ write, query: mock() });
    renderEditorAs(["TenantAdmin"]);

    await act(async () => {
      editTitle("Impressum neu");
      fireEvent.click(saveButton());
      await Promise.resolve();
    });

    expect(write).toHaveBeenCalledTimes(1);
    const [, payload] = write.mock.calls[0] as unknown as [unknown, Record<string, unknown>];
    expect(payload[field]).toBe(expected);
  });
});
