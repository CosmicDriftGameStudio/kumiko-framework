import { describe, expect, test } from "bun:test";
import * as path from "node:path";
import { guard } from "../guard-no-framed-extension-sections";
import { memoryProject } from "./source-fixtures";

const PLUGIN = "src/features/demo/web/client-plugin.tsx";

/** Runs the guard over `files`; `entries` limits which of them are handed to it. */
function violationsIn(files: Record<string, string>, entries: string[] = Object.keys(files)) {
  const absolute = (file: string) => path.join(process.cwd(), file);
  const project = memoryProject(
    Object.fromEntries(Object.entries(files).map(([file, text]) => [absolute(file), text])),
  );
  return guard.run(entries.map((file) => project.getSourceFileOrThrow(absolute(file)))).violations;
}

/** Client-plugin source: `component`, a client function registering `registry`, then `screens`. */
const client = (component: string, registry: string, screens = "", name = "demoClient") =>
  `${component}
export function ${name}() {
  return { extensionSectionComponents: ${registry} };
}${screens === "" ? "" : `\n${screens}`}`;

const card = (name: string, tag = "Card") => `function ${name}() { return <${tag}>x</${tag}>; }`;
const titled = (name: string, title: string) =>
  `function ${name}() { return <Card slots={{ title: "${title}" }}>x</Card>; }`;
const usage = (kind: string, id: string) =>
  `{ kind: "${kind}", component: { react: { __component: ${id} } } }`;
const slot = (type: string, position: string, id: string) =>
  `const screen = { type: "${type}", slots: { ${position}: { react: { __component: ${id} } } } };`;
const dashboard = (id: string) =>
  `const screen = { type: "dashboard", panels: [{ kind: "custom", id: "cap-cards", component: { react: { __component: ${id} } } }] };`;

describe("guard-no-framed-extension-sections", () => {
  test("flags a registered extension-section component rendering its own Card", () => {
    const source = client(titled("NotesSection", "Notes"), "{ notes: NotesSection }");
    const violations = violationsIn({ [PLUGIN]: source });
    expect(violations).toHaveLength(1);
    expect(violations[0]?.message).toContain("NotesSection");
    expect(violations[0]?.message).toContain("Card");
  });

  const NOTES = `${card("NotesSection")}\n`;
  const TAGS = card("TagsFilter");
  const TAGS_REGISTRY = "{ [TAGS_FILTER_EXTENSION_NAME]: TagsFilter }";
  const CAP = card("CapCards");
  const SHARED = `${NOTES}const shared = { notes: NotesSection };`;

  test.each<[string, number, string]>([
    [
      "SectionCard and CollapsibleSection are flagged the same way",
      2,
      client(
        `const NotesSection = () => <SectionCard>x</SectionCard>;\nconst HistorySection = () => <CollapsibleSection>y</CollapsibleSection>;`,
        "{ notes: NotesSection, history: HistorySection }",
      ),
    ],
    ["shorthand registration is resolved", 1, client(NOTES, "{ NotesSection }")],
    ["a registry held in a variable is resolved", 1, client(SHARED, "shared")],
    [
      "a shorthand registry property is resolved",
      1,
      `${NOTES}const extensionSectionComponents = { notes: NotesSection };\nexport const a = { extensionSectionComponents };`,
    ],
    ["a spread registry is resolved", 1, client(SHARED, "{ ...shared }")],
    [
      "plain containers instead of a card are allowed",
      0,
      client(
        `function NotesSection() { return <div className="flex flex-col gap-3"><Heading>Notes</Heading>x</div>; }`,
        "{ notes: NotesSection }",
      ),
    ],
    [
      "the same JSX in a component that is not registered is ignored",
      0,
      client(titled("StandaloneScreen", "Notes"), "{}"),
    ],
    ["a file without any registration is a no-op", 0, card("NotesSection")],
    [
      "a registration imported from an external package (constant-keyed) is not flagged",
      0,
      client(
        'import { NotesSection, NOTES_SECTION_EXTENSION_NAME } from "@cosmicdrift/kumiko-bundled-features/notes-history";',
        "{ [NOTES_SECTION_EXTENSION_NAME]: NotesSection }",
      ),
    ],
    [
      "a component used only as a dashboard custom panel is not flagged",
      0,
      client(
        CAP,
        "{ [CAP_CARDS_PANEL_COMPONENT]: CapCards }",
        dashboard("CAP_CARDS_PANEL_COMPONENT"),
      ),
    ],
    [
      "a component used only as an entityEdit header slot is not flagged",
      0,
      client(TAGS, TAGS_REGISTRY, slot("entityEdit", "header", "TAGS_FILTER_EXTENSION_NAME")),
    ],
    [
      "slots.header of a projectionDetail screen is still flagged",
      1,
      client(TAGS, TAGS_REGISTRY, slot("projectionDetail", "header", "TAGS_FILTER_EXTENSION_NAME")),
    ],
    [
      "slots.header of an entityList screen is still flagged",
      1,
      client(TAGS, TAGS_REGISTRY, slot("entityList", "header", "TAGS_FILTER_EXTENSION_NAME")),
    ],
    [
      "a string-literal registry key and a string-literal usage correlate",
      0,
      client(
        card("FilterEcho", "SectionCard"),
        '{ "widgets-dashboard-filter-echo": FilterEcho }',
        `const screen = ${usage("custom", '"widgets-dashboard-filter-echo"')};`,
      ),
    ],
    [
      "a resolved const key correlates with the equal string-literal usage",
      0,
      client(
        `const PANEL_COMPONENT = "cap-cards-panel";\n${CAP}`,
        "{ [PANEL_COMPONENT]: CapCards }",
        `const screen = ${usage("custom", '"cap-cards-panel"')};`,
      ),
    ],
    [
      "a string-literal usage does not match an unresolvable computed key of the same text",
      1,
      client(CAP, "{ [FOO]: CapCards }", `const screen = ${usage("custom", '"FOO"')};`),
    ],
    [
      "use as a section wins over use as a custom panel elsewhere",
      1,
      client(
        card("NotesSection"),
        "{ [NOTES_SECTION_EXTENSION_NAME]: NotesSection }",
        `const sectionScreen = ${usage("extension", "NOTES_SECTION_EXTENSION_NAME")};\nconst panelScreen = ${usage("custom", "NOTES_SECTION_EXTENSION_NAME")};`,
      ),
    ],
    [
      "a footer slot usage does not exempt a component (non-goal, out of scope)",
      1,
      client(
        card("SomeSection"),
        "{ [SOME_CONST]: SomeSection }",
        "const screen = { slots: { footer: { react: { __component: SOME_CONST } } } };",
      ),
    ],
    [
      "the ignore tag on the JSX element suppresses the finding",
      0,
      client(
        "function NotesSection() {\n\t// kumiko-lint-ignore no-framed-extension-sections legacy bridge, migrates in fw#9999\n\treturn <Card>x</Card>;\n}",
        "{ notes: NotesSection }",
      ),
    ],
  ])("%s", (_name, count, source) => {
    expect(violationsIn({ [PLUGIN]: source })).toHaveLength(count);
  });

  test("resolves a registration imported through a barrel (client-app.tsx component map)", () => {
    const header = "src/features/vehicle/web/vehicle-hub-header.tsx";
    const violations = violationsIn(
      {
        [header]: `export ${titled("VehicleHubHeader", "Vehicle")}`,
        "src/features/vehicle/web/index.ts": `export { VehicleHubHeader } from "./vehicle-hub-header";`,
        "src/client-app.tsx": client(
          'import { VehicleHubHeader } from "./features/vehicle/web";',
          "{ vehicleHub: VehicleHubHeader }",
          "",
          "clientApp",
        ),
      },
      ["src/client-app.tsx", header],
    );
    expect(violations).toHaveLength(1);
    expect(violations[0]?.file).toContain("vehicle-hub-header.tsx");
    expect(violations[0]?.message).toContain("VehicleHubHeader");
  });

  test("follows a registered component that delegates the Card to a child component", () => {
    const violations = violationsIn({
      "src/features/vehicle-photos/web/vehicle-photo-gallery.tsx": `export ${card("VehiclePhotoGallery", "SectionCard")}`,
      "src/features/vehicle/web/vehicle-photos-section.tsx": `import { VehiclePhotoGallery } from "../../vehicle-photos/web/vehicle-photo-gallery";
export function VehiclePhotosSection() { return <VehiclePhotoGallery />; }`,
      "src/client-app.tsx": client(
        'import { VehiclePhotosSection } from "./features/vehicle/web/vehicle-photos-section";',
        "{ photos: VehiclePhotosSection }",
        "",
        "clientApp",
      ),
    });
    expect(violations).toHaveLength(1);
    expect(violations[0]?.file).toContain("vehicle-photo-gallery.tsx");
    expect(violations[0]?.message).toContain("VehiclePhotosSection");
    expect(violations[0]?.message).toContain("via VehiclePhotosSection -> VehiclePhotoGallery");
  });

  test("two features with a same-named local const do not share the custom-panel exemption", () => {
    const feature = (panel: string, component: string, name: string, screens = "") =>
      client(
        `const PANEL_COMPONENT = "${panel}";\n${card(component)}`,
        `{ [PANEL_COMPONENT]: ${component} }`,
        screens,
        name,
      );
    const violations = violationsIn({
      "src/features/a/web/client-plugin.tsx": feature(
        "a-panel",
        "CapCards",
        "aClient",
        `const screen = ${usage("custom", "PANEL_COMPONENT")};`,
      ),
      "src/features/b/web/client-plugin.tsx": feature("b-panel", "OtherCards", "bClient"),
    });
    expect(violations).toHaveLength(1);
    expect(violations[0]?.message).toContain("OtherCards");
  });

  test("a custom-panel usage inside a test file does not exempt a production component", () => {
    const violations = violationsIn({
      [PLUGIN]: client(CAP, "{ [CAP_CARDS_PANEL_COMPONENT]: CapCards }"),
      "src/features/demo/__tests__/screen.test.tsx": dashboard("CAP_CARDS_PANEL_COMPONENT"),
    });
    expect(violations).toHaveLength(1);
    expect(violations[0]?.message).toContain("CapCards");
  });
});
