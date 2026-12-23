import { afterEach, describe, expect, mock, test } from "bun:test";
// mock.module replaces imports for all consumers — static imports before
// mock.module still see the mocked version because Bun intercepts at the
// loader level (same pattern as editor-read-only.test.tsx).
import { useShellUser } from "@cosmicdrift/kumiko-bundled-features/auth-email-password/web";
import type { TreeChildrenSubscribe, TreeNode } from "@cosmicdrift/kumiko-framework/engine";
import {
  CONTENT_EDITOR_ELEMENT_ID,
  type ContentEditorComponent,
  ContentEditorsProvider,
  createStaticLocaleResolver,
  kumikoDefaultTranslations,
  LocaleProvider,
  PrimitivesProvider,
  type TranslationsByLocale,
} from "@cosmicdrift/kumiko-renderer";
import { defaultPrimitives, PlainContentEditor } from "@cosmicdrift/kumiko-renderer/web";
import { waitFor } from "@cosmicdrift/kumiko-testing/helpers";
import { mockModuleForFile } from "@cosmicdrift/kumiko-testing/helpers/mock-module";
import { fireEvent, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { textBlocksClient } from "../client-plugin.tsx";
import { canWriteContent } from "../collection-lookup.ts";
import { defaultTranslations } from "../i18n.ts";

mockModuleForFile(
  "@cosmicdrift/kumiko-bundled-features/auth-email-password/web",
  await import("@cosmicdrift/kumiko-bundled-features/auth-email-password/web"),
  {
    useShellUser: mock(),
  },
);

mockModuleForFile("@cosmicdrift/kumiko-renderer", await import("@cosmicdrift/kumiko-renderer"), {
  useDispatcher: mock(() => ({ write: mock(), query: mock() })),
  useQuery: mock(() => ({
    data: {
      slug: "reminder",
      locale: "de",
      title: "Reminder",
      content: "Hi",
      contentFormat: "plain",
      folder: null,
    },
    loading: false,
    error: null,
    refetch: mock(),
  })),
  useAppFeatures: mock(() => [
    {
      featureName: "mail",
      contentCollections: [
        {
          id: "prompts",
          kind: "ai-prompt",
          contentFormat: "plain",
          variableSchema: { customerName: "Jane" },
          nav: { label: "mail:nav.prompts" },
        },
        {
          id: "pdfDocs",
          kind: "document-pdf",
          contentFormat: "document",
          variableSchema: {},
          nav: { label: "mail:nav.pdfDocs" },
        },
        {
          id: "mailDocs",
          kind: "mail",
          contentFormat: "document",
          variableSchema: {},
          nav: { label: "mail:nav.mailDocs" },
        },
        {
          id: "signatures",
          kind: "text-block",
          contentFormat: "plain",
          ownership: "user",
          access: { roles: ["User"] },
          variableSchema: {},
          nav: { label: "mail:nav.signatures" },
        },
        {
          id: "stubDocs",
          kind: "mail",
          contentFormat: "document",
          variableSchema: {},
          nav: { label: "mail:nav.stubDocs" },
        },
      ],
    },
  ]),
});

const origFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = origFetch;
});

type SentRequest = { type: string; payload: Record<string, unknown> };

const json = (data: unknown): Response =>
  new Response(JSON.stringify({ data }), {
    status: 200,
    headers: { "content-type": "application/json" },
  });

function stubFetch(respond: (request: SentRequest) => Response): SentRequest[] {
  const requests: SentRequest[] = [];
  // bun's mock lacks preconnect etc. of the fetch signature, hence the double cast.
  globalThis.fetch = mock(async (_url: string, init?: RequestInit) => {
    const request = JSON.parse(String(init?.body)) as SentRequest;
    requests.push(request);
    return respond(request);
  }) as unknown as typeof fetch;
  return requests;
}

const block = (slug: string, title: string, overrides: object = {}) => ({
  slug,
  locale: "de",
  title,
  content: "x",
  folder: null,
  modifiedAt: null,
  ...overrides,
});

const collection = (id: string, kind: string) => ({
  id,
  kind,
  nav: { label: `mail:nav.${id}` },
  navQn: `mail:nav:${id}`,
});

const signatures = {
  ...collection("signatures", "text-block"),
  ownership: "user" as const,
};

type CollectionInput = Parameters<
  NonNullable<ReturnType<typeof textBlocksClient>["navProvidersFromCollections"]>
>[0][number];

const providersFor = (...collections: CollectionInput[]) =>
  textBlocksClient().navProvidersFromCollections?.(collections);

async function firstEmit(
  provider: TreeChildrenSubscribe | undefined,
): Promise<readonly TreeNode[]> {
  if (provider === undefined) throw new Error("provider missing");
  let emitted: readonly TreeNode[] | undefined;
  let failed: Error | undefined;
  const unsubscribe = provider()(
    (nodes) => {
      emitted = nodes;
    },
    (e) => {
      failed = e;
    },
  );
  try {
    await waitFor(() => emitted !== undefined || failed !== undefined);
  } finally {
    // A leftover subscription would also answer later save refreshes.
    unsubscribe?.();
  }
  if (failed !== undefined) throw failed;
  return emitted ?? [];
}

function asShellUser(roles: readonly string[]): void {
  // biome-ignore lint/suspicious/noExplicitAny: Bun mock function
  (useShellUser as any).mockReturnValue({ id: "u1", roles });
}

function renderEditor(
  collectionId?: string,
  options: {
    client?: ReturnType<typeof textBlocksClient>;
    translations?: TranslationsByLocale[];
    primitives?: Parameters<typeof PrimitivesProvider>[0]["value"];
    editors?: Record<string, ContentEditorComponent>;
  } = {},
): void {
  const {
    client = textBlocksClient(),
    translations = [defaultTranslations],
    primitives = defaultPrimitives,
    editors,
  } = options;
  const Editor = client.resolvers?.["template-resolver:edit"];
  if (Editor === undefined) throw new Error("Editor not registered");
  const target = {
    featureId: "template-resolver",
    action: "edit",
    args: { slug: "reminder", locale: "de", collectionId },
  } as const;
  const withEditors = (children: ReactNode): ReactNode => {
    if (editors === undefined) return children;
    return <ContentEditorsProvider value={editors}>{children}</ContentEditorsProvider>;
  };
  render(<Editor target={target} onClose={() => {}} />, {
    wrapper: ({ children }) => (
      <LocaleProvider
        resolver={createStaticLocaleResolver({ locale: "en" })}
        fallbackBundles={translations}
      >
        <PrimitivesProvider value={primitives}>{withEditors(children)}</PrimitivesProvider>
      </LocaleProvider>
    ),
  });
}

describe("textBlocksClient — shape", () => {
  test("without navId: no navProvider/navEntities (no leak), but the resolver remains", () => {
    const def = textBlocksClient();
    expect(def.name).toBe("template-resolver");
    expect(def.navProviders).toBeUndefined();
    expect(def.navEntities).toBeUndefined();
    expect(def.resolvers?.["template-resolver:edit"]).toBeDefined();
  });

  test("with navId: provider + SSE entities under exactly this QN", () => {
    const navId = "publicstatus:nav:content";
    const def = textBlocksClient({ navId });
    expect(Object.keys(def.navProviders ?? {})).toEqual([navId]);
    expect(def.navEntities?.[navId]).toEqual(["template-resource"]);
  });
});

describe("textBlocksClient — Provider unwraps the content container", () => {
  test("emits Folder/Leaves directly, with no 'Content' wrapper node", async () => {
    const blocks = [
      block("imprint", "Imprint"),
      block("hero", "Hero", { content: null, folder: "page" }),
    ];
    stubFetch(() => json({ blocks }));
    const navId = "x:nav:content";

    const emitted = await firstEmit(textBlocksClient({ navId }).navProviders?.[navId]);

    const labels = emitted.map((n) => n.label).sort();
    // Root leaf "Imprint" and folder "page" directly.
    expect(labels).not.toContain("Content");
    expect(labels).toEqual(["Imprint", "page"]);
  });
});

describe("textBlocksClient — content collections", () => {
  test("one provider + SSE entities per declared collection, keyed on the schema's nav QN", () => {
    const derived = providersFor(
      collection("templates", "mail"),
      collection("prompts", "ai-prompt"),
    );

    expect(Object.keys(derived?.providers ?? {}).sort()).toEqual([
      "mail:nav:prompts",
      "mail:nav:templates",
    ]);
    expect(derived?.entities?.["mail:nav:templates"]).toEqual(["template-resource"]);
  });

  test("no collections declared → nothing derived", () => {
    expect(Object.keys(providersFor()?.providers ?? {})).toEqual([]);
  });

  test("a collection's provider calls that collection's handler and stamps its id on the edit target", async () => {
    const requests = stubFetch(() => json({ blocks: [block("reminder", "Reminder")] }));
    const derived = providersFor(collection("templates", "mail"));

    const emitted = await firstEmit(derived?.providers["mail:nav:templates"]);

    // The collection's own handler carries its access rule — a shared one
    // taking a kind would have to admit every collection's roles at once.
    expect(requests.at(-1)?.type).toBe("template-resolver:query:templates-list");
    // Without the collection id on the target, the editor would read and write
    // through the public text-block pair instead of this collection.
    expect(emitted[0]?.target?.args).toMatchObject({
      slug: "reminder",
      collectionId: "templates",
    });
  });

  const navId = "publicstatus:nav:content";
  test.each<[string, () => TreeChildrenSubscribe | undefined, string]>([
    [
      // Declared as a collection → the app's declared access, not anonymous reach.
      "a text-block collection also uses its own handler — declared means declared",
      () => providersFor(collection("pages", "text-block"))?.providers["mail:nav:pages"],
      "template-resolver:query:pages-list",
    ],
    [
      // publicstatus renders its sidebar on public pages without a session.
      "the hand-wired navId path stays on the anonymous-capable query",
      () => textBlocksClient({ navId }).navProviders?.[navId],
      "template-resolver:query:by-tenant",
    ],
  ])("%s", async (_name, provider, sentType) => {
    const requests = stubFetch(() => json({ blocks: [] }));
    provider()?.()(() => {});
    await waitFor(() => requests.length > 0);

    expect(requests.at(-1)?.type).toBe(sentType);
  });
});

describe("textBlocksClient — tenant override only where the server allows it", () => {
  const ok = () => json({ blocks: [block("default", "Default", { locale: "en" })] });
  const navId = "x:nav:content";
  const overrideProvider = () =>
    textBlocksClient({ navId, tenantId: "system" }).navProviders?.[navId];
  const payloadsOf = (requests: SentRequest[]) => requests.map((request) => request.payload);

  test("a per-user collection never sends the override, so its author sees their own entries", async () => {
    const requests = stubFetch(ok);
    const derived = textBlocksClient({ tenantId: "system" }).navProvidersFromCollections?.([
      signatures,
    ]);

    const nodes = await firstEmit(derived?.providers["mail:nav:signatures"]);

    expect(payloadsOf(requests)).toEqual([{}]);
    expect(nodes[0]?.target?.args).not.toHaveProperty("tenantIdOverride");
  });

  test("a non-SystemAdmin denied the override reads the session tenant and edits there", async () => {
    const denied = JSON.stringify({
      error: { details: { reason: "tenant_override_requires_system_admin" } },
    });
    const requests = stubFetch(({ payload }) => {
      if (payload["tenantIdOverride"] === undefined) return ok();
      return new Response(denied, { status: 403 });
    });

    const nodes = await firstEmit(overrideProvider());

    expect(payloadsOf(requests)).toEqual([{ tenantIdOverride: "system" }, {}]);
    expect(nodes[0]?.target?.args).not.toHaveProperty("tenantIdOverride");
  });

  test("a SystemAdmin keeps the override on the tree and on the edit target", async () => {
    const requests = stubFetch(ok);

    const nodes = await firstEmit(overrideProvider());

    expect(payloadsOf(requests)).toEqual([{ tenantIdOverride: "system" }]);
    expect(nodes[0]?.target?.args).toMatchObject({ tenantIdOverride: "system" });
  });

  test("any other 403 stays an error instead of silently switching tenants", async () => {
    stubFetch(() => new Response("csrf mismatch", { status: 403 }));

    await expect(firstEmit(overrideProvider())).rejects.toThrow("403");
  });
});

describe("canWriteContent — Save follows the server's access rule", () => {
  test("a collection's own access decides, so a member may save their signature", () => {
    expect(canWriteContent({ access: { roles: ["User"] } }, ["User"])).toBe(true);
  });

  test("a collection without access falls back to the server default, SystemAdmin only", () => {
    expect(canWriteContent({}, ["TenantAdmin"])).toBe(false);
    expect(canWriteContent({}, ["SystemAdmin"])).toBe(true);
  });

  test("the public text-block pair stays TenantAdmin or SystemAdmin", () => {
    expect(canWriteContent(undefined, ["TenantAdmin"])).toBe(true);
    expect(canWriteContent(undefined, ["User"])).toBe(false);
  });
});

describe("textBlocksClient — a save refreshes the collection tree", () => {
  test("a new per-user entry shows in the tree without a reload", async () => {
    let saved = false;
    const savedEntry = block("reminder", "My signature");
    const requests = stubFetch(() => json({ blocks: saved ? [savedEntry] : [] }));
    const { useDispatcher } = await import("@cosmicdrift/kumiko-renderer");
    // biome-ignore lint/suspicious/noExplicitAny: Bun mock function
    (useDispatcher as any).mockReturnValue({
      write: mock(async () => {
        saved = true;
        return { isSuccess: true, data: { isNew: true } };
      }),
      query: mock(),
    });
    // Bun shares module mocks across test files in one run, so useAppFeatures
    // may not know this collection here; both roles keep Save visible either way.
    asShellUser(["User", "TenantAdmin"]);

    const client = textBlocksClient();
    const derived = client.navProvidersFromCollections?.([
      { ...signatures, access: { roles: ["User"] } },
    ]);
    let treeLabels: readonly string[] = [];
    const unsubscribe = derived?.providers["mail:nav:signatures"]?.()((nodes) => {
      treeLabels = nodes.map((node) => node.label);
    });
    await waitFor(() => requests.length === 1);

    renderEditor("signatures", { client });
    // Save stays disabled until something changed.
    fireEvent.change(screen.getByLabelText(/title/i), { target: { value: "My signature" } });
    fireEvent.click(screen.getByTestId("editor-save"));

    await waitFor(() => treeLabels.length > 0);
    unsubscribe?.();
    expect(treeLabels).toEqual(["My signature"]);
  });
});

const PageHeaderTitleProbe = ({ title }: { readonly title?: string }) => (
  <div data-testid="page-header-title">{title}</div>
);

describe("textBlocksClient — the editor names the page after its entry", () => {
  test("the page header shows the entry title instead of the screen behind the editor", () => {
    asShellUser(["TenantAdmin"]);
    renderEditor(undefined, {
      primitives: { ...defaultPrimitives, PageHeader: PageHeaderTitleProbe },
    });

    expect(screen.getByTestId("page-header-title").textContent).toBe("Reminder");
  });
});

describe("textBlocksClient — plain contentFormat editor wiring", () => {
  test("contentEditors.plain is registered as PlainContentEditor", () => {
    expect(textBlocksClient().contentEditors?.["plain"]).toBe(PlainContentEditor);
  });

  test("a collection's variableSchema renders as chip placeholders on its plain editor", () => {
    asShellUser(["TenantAdmin"]);
    renderEditor("prompts", { editors: textBlocksClient().contentEditors ?? {} });

    // A registry-key typo or a field rename on contentCollections silently falls back to
    // variables={[]}. The rail lists the same variable, so pin the chip in the insert bar.
    screen.getByText("{{customerName}}", { selector: "button" });
  });
});

const DocumentStub: ContentEditorComponent = () => <div data-testid="document-stub-editor" />;

describe("textBlocksClient — findContentFormat resolves collectionId to the registered editor", () => {
  test("a collection declared with contentFormat 'document' renders the registered document editor, not the textarea fallback", () => {
    asShellUser(["TenantAdmin"]);
    renderEditor("stubDocs", { editors: { document: DocumentStub } });

    // A broken collectionId → contentFormat mapping resolves to undefined, and
    // useContentEditor then silently swaps in the plain textarea.
    screen.getByTestId("document-stub-editor");
    expect(document.getElementById(CONTENT_EDITOR_ELEMENT_ID)).toBeNull();
  });
});

describe("textBlocksClient — document editor block set follows the collection kind", () => {
  test.each<[string, string, string, string]>([
    [
      "a document-pdf collection offers Page break and no Button block",
      "pdfDocs",
      "Page break",
      "Button",
    ],
    [
      "a mail collection offers the Button block and no Page break",
      "mailDocs",
      "Button",
      "Page break",
    ],
  ])("%s", async (_name, collectionId, offered, absent) => {
    asShellUser(["TenantAdmin"]);
    renderEditor(collectionId, {
      translations: [kumikoDefaultTranslations, defaultTranslations],
      editors: textBlocksClient().contentEditors ?? {},
    });

    await screen.findByRole("button", { name: offered });
    expect(screen.queryByRole("button", { name: absent })).toBeNull();
  });
});
