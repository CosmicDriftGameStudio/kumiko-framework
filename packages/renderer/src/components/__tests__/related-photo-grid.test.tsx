import { describe, expect, test } from "bun:test";
import { render } from "@testing-library/react";
import { createStaticLocaleResolver, LocaleProvider } from "../../i18n.tsx";
import { kumikoDefaultTranslations } from "../../i18n-defaults.ts";
import { PrimitivesProvider } from "../../primitives.tsx";
import { defaultPrimitives } from "../../web/primitives/index.tsx";
import { RelatedPhotoGrid } from "../related-photo-grid.tsx";

function renderGrid(urls: readonly string[]) {
  return render(
    <LocaleProvider
      resolver={createStaticLocaleResolver({ locale: "en-US" })}
      fallbackBundles={[kumikoDefaultTranslations]}
    >
      <PrimitivesProvider value={defaultPrimitives}>
        <RelatedPhotoGrid
          rows={urls.map((url, index) => ({ id: `r${index}`, url }))}
          photoGrid={{ imageUrlField: "url" }}
          rowActions={undefined}
          onActionError={() => {}}
        />
      </PrimitivesProvider>
    </LocaleProvider>,
  );
}

describe("RelatedPhotoGrid image URLs", () => {
  test("a same-origin file link renders as an image", () => {
    const { container } = renderGrid(["/api/files/link/abc"]);
    expect(container.querySelector("img")?.getAttribute("src")).toBe("/api/files/link/abc");
  });

  test("a same-origin path outside the file routes does not reach an image element", () => {
    const { container } = renderGrid(["/api/auth/logout"]);
    expect(container.querySelector("img")).toBeNull();
  });

  test("a protocol-relative URL does not reach an image element", () => {
    const { container } = renderGrid(["//evil.test/x.png"]);
    expect(container.querySelector("img")).toBeNull();
  });

  test("an absolute URL on the app origin outside the file routes does not reach an image element", () => {
    const { container } = renderGrid([`${window.location.origin}/api/auth/logout`]);
    expect(container.querySelector("img")).toBeNull();
  });

  test("an absolute URL on the app origin inside the file routes renders", () => {
    const url = `${window.location.origin}/api/files/link/abc`;
    const { container } = renderGrid([url]);
    expect(container.querySelector("img")?.getAttribute("src")).toBe(url);
  });
});
