import { afterEach, describe, expect, test } from "bun:test";
import { type ReactNode, useEffect } from "react";
import {
  ExtensionSectionFallbackContext,
  ExtensionSectionsProvider,
} from "../../app/extension-sections.tsx";
import { ExtensionSectionMount } from "../../components/edit-mounts.tsx";
import { PrimitivesProvider } from "../../primitives.tsx";
import { cleanup, render, screen } from "../../web/__tests__/test-utils.tsx";

import { mockSafeAreaContext } from "../test-setup/safe-area-mock.ts";

mockSafeAreaContext();
await import("../test-setup/react-native-web-alias.ts");
const { createGapCollector } = await import("../gaps.ts");
const { GapCollectorProvider, WebOnlySection } = await import("../placeholders.tsx");
const { createNativePrimitives } = await import("../primitives.tsx");
const { NativeField } = await import("../field.tsx");
const { NativeForm } = await import("../form.tsx");

afterEach(cleanup);

const section = {
  kind: "extension" as const,
  contributesToFormSubmit: false,
  title: "Bisherige Updates",
  component: { react: { __component: "post-updates" }, native: null },
};

describe("extension section without a native component", () => {
  test("renders nothing of its frame or a developer text, and reports the gap", () => {
    const collector = createGapCollector();
    render(
      <PrimitivesProvider value={createNativePrimitives()}>
        <GapCollectorProvider collector={collector}>
          <ExtensionSectionFallbackContext value={WebOnlySection}>
            <NativeForm onSubmit={() => {}}>
              <NativeField id="x" label="Feld">
                <span>Feldinhalt</span>
              </NativeField>
              <ExtensionSectionMount section={section} entityName="incident" entityId={null} />
            </NativeForm>
          </ExtensionSectionFallbackContext>
        </GapCollectorProvider>
      </PrimitivesProvider>,
    );
    screen.getByText("Feldinhalt");
    expect(screen.queryByText("Bisherige Updates")).toBeNull();
    expect(screen.queryByText(/not registered/)).toBeNull();
    expect(collector.names()).toEqual(["Extension section"]);
  });

  test("without a fallback the developer hint stays, as on the web", () => {
    render(<ExtensionSectionMount section={section} entityName="incident" entityId={null} />);
    screen.getByText(/not registered in clientFeatures/);
  });
});

function StubSection(): ReactNode {
  return <span>Stub-Inhalt</span>;
}

describe("extension section with a registered native component", () => {
  test("mounts the component handed in through the provider and reports no gap", () => {
    const collector = createGapCollector();
    const stubSection = {
      ...section,
      component: { react: { __component: "Stub" }, native: null },
    };
    render(
      <PrimitivesProvider value={createNativePrimitives()}>
        <GapCollectorProvider collector={collector}>
          <ExtensionSectionsProvider value={{ Stub: StubSection }}>
            <ExtensionSectionFallbackContext value={WebOnlySection}>
              <ExtensionSectionMount section={stubSection} entityName="incident" entityId={null} />
            </ExtensionSectionFallbackContext>
          </ExtensionSectionsProvider>
        </GapCollectorProvider>
      </PrimitivesProvider>,
    );
    screen.getByText("Stub-Inhalt");
    expect(collector.names()).toEqual([]);
  });
});

function EmptyStubSection({
  reportEmpty,
}: {
  readonly reportEmpty?: (empty: boolean) => void;
}): ReactNode {
  useEffect(() => {
    reportEmpty?.(true);
  }, [reportEmpty]);
  return <span>Hinweisband</span>;
}

describe("extension section that reports itself empty", () => {
  test("the host drops the whole section, title included", () => {
    render(
      <PrimitivesProvider value={createNativePrimitives()}>
        <ExtensionSectionsProvider value={{ Stub: EmptyStubSection }}>
          <ExtensionSectionMount
            section={{ ...section, component: { react: { __component: "Stub" }, native: null } }}
            entityName="incident"
            entityId={null}
          />
        </ExtensionSectionsProvider>
      </PrimitivesProvider>,
    );
    expect(screen.queryByText("Bisherige Updates")).toBeNull();
    expect(screen.queryByText("Hinweisband")).toBeNull();
  });
});

describe("extension section naming different react and native components", () => {
  const twoNames = {
    ...section,
    component: { react: { __component: "WebOnly" }, native: { __component: "PhoneOnly" } },
  };

  test("mounts the native name when only that one is registered", () => {
    render(
      <PrimitivesProvider value={createNativePrimitives()}>
        <ExtensionSectionsProvider value={{ PhoneOnly: StubSection }}>
          <ExtensionSectionMount section={twoNames} entityName="incident" entityId={null} />
        </ExtensionSectionsProvider>
      </PrimitivesProvider>,
    );
    screen.getByText("Stub-Inhalt");
  });

  test("with neither registered the hint names the react component", () => {
    render(<ExtensionSectionMount section={twoNames} entityName="incident" entityId={null} />);
    screen.getByText(/WebOnly/);
  });
});
