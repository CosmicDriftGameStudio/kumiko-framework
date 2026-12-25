// Stage for the NavTree tests: a feature schema of navs and list screens, the tree on a route, with
// children from providers, and the handles tests need.
import type { TreeChildrenSubscribe, TreeNode } from "@cosmicdrift/kumiko-framework/engine";
import { act } from "@testing-library/react";
import type { ComponentProps, ReactElement } from "react";
import type { FeatureSchema } from "../../index.ts";
import { NavProvider } from "../../index.ts";
import { createStubNav } from "../../testing.ts";
import { NavProvidersProvider } from "../app/nav-providers-context.tsx";
import { NavTree } from "../layout/nav-tree.tsx";
import { ShellNavStyleProvider } from "../layout/shell-style.tsx";
import { fireEvent, renderWithSidebar, screen } from "./test-utils.tsx";

export type Navs = NonNullable<FeatureSchema["navs"]>;
type Nav = Navs[number];
export type Screens = FeatureSchema["screens"];

export const entityList = (id: string, entity = "x"): Screens[number] => ({
  id,
  type: "entityList",
  entity,
  columns: [],
});

export const link = (id: string, label: string, extra: Partial<Nav> = {}): Nav => ({
  id,
  label,
  screen: id,
  ...extra,
});

/** Navs in the given order; every screen they link to exists as a list unless `screens` is set. */
export function schemaOf(navs: Navs, screens?: Screens, featureName = "cms"): FeatureSchema {
  const linked = navs.flatMap((nav) => (nav.screen === undefined ? [] : [entityList(nav.screen)]));
  const ordered = navs.map((nav, index) => ({ order: index, ...nav }));
  return { featureName, entities: {}, screens: screens ?? linked, navs: ordered };
}

/** The same menu, long enough to show the search field. */
export const withSearch = (schema: FeatureSchema): FeatureSchema => {
  const more = Array.from({ length: 8 }, (_, index) => link(`more-${index}`, `More ${index}`));
  return schemaOf([...(schema.navs ?? []), ...more]);
};

type TreeOptions = Partial<Omit<ComponentProps<typeof NavTree>, "schema">> & {
  readonly route?: { readonly screenId: string; readonly entityId?: string };
  readonly shell?: ComponentProps<typeof ShellNavStyleProvider>["value"];
};

export function navTree(schema: FeatureSchema, { route, shell, ...props }: TreeOptions = {}) {
  const nav = createStubNav({
    route,
    hrefFor: (target) => ("screenId" in target ? `/${target.screenId}` : ""),
  });
  const tree = (
    <NavProvider value={nav}>
      <NavTree schema={schema} {...props} />
    </NavProvider>
  );
  return shell === undefined ? (
    tree
  ) : (
    <ShellNavStyleProvider value={shell}>{tree}</ShellNavStyleProvider>
  );
}

export const mountTree = (schema: FeatureSchema, options?: TreeOptions) =>
  renderWithSidebar(navTree(schema, options));

export const pageLeaf = (slug: string): TreeNode => ({
  label: slug,
  target: { featureId: "cms", action: "edit", args: { slug } },
});

export const providerOf =
  (nodes: () => readonly TreeNode[], cleanup = () => {}): TreeChildrenSubscribe =>
  () =>
  (emit) => {
    emit(nodes());
    return cleanup;
  };

/** "Content" takes its children from a provider. */
export const contentSchema = (extra: Partial<Nav> = {}) =>
  schemaOf([{ id: "content", label: "Content", provider: true, ...extra }]);

export async function mountProvided({
  schema = contentSchema(),
  nodes = () => [pageLeaf("apex")],
  provider = providerOf(nodes),
  frame = (tree) => tree,
}: {
  readonly schema?: FeatureSchema;
  readonly nodes?: () => readonly TreeNode[];
  readonly provider?: TreeChildrenSubscribe | null;
  readonly frame?: (tree: ReactElement) => ReactElement;
} = {}) {
  const providers = new Map(provider === null ? [] : [["cms:nav:content", provider] as const]);
  const entities = new Map([["cms:nav:content", ["text-block"]]]);
  return await act(async () =>
    renderWithSidebar(
      frame(
        <NavProvidersProvider value={providers} entities={entities}>
          {navTree(schema)}
        </NavProvidersProvider>,
      ),
    ),
  );
}

export function chevronOf(label: string): HTMLButtonElement {
  const item = screen.getByText(label).closest("li");
  const button = item?.querySelector<HTMLButtonElement>("button[aria-expanded]");
  if (button === null || button === undefined) throw new Error(`no chevron for ${label}`);
  return button;
}

export const toggle = (label: string) => fireEvent.click(chevronOf(label));

// The search field is the tree's only input; its role avoids depending on the placeholder text.
export const search = (value: string) =>
  fireEvent.change(screen.getByRole("textbox"), { target: { value } });

/** Which of these labels the tree shows. */
export const shown = (...labels: string[]) =>
  labels.filter((label) => screen.queryByText(label) !== null);
