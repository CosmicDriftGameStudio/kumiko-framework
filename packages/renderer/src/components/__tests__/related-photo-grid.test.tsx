import { expect, test } from "bun:test";
import { render } from "@testing-library/react";
import { createStaticLocaleResolver, LocaleProvider } from "../../i18n.tsx";
import { PrimitivesProvider } from "../../primitives.tsx";
import { defaultPrimitives } from "../../web/primitives/index.tsx";
import { RelatedPhotoGrid } from "../related-photo-grid.tsx";

const origin = window.location.origin;

test.each([
  ["a same-origin file link", "/api/files/link/abc", true],
  ["an absolute file link on the app origin", `${origin}/api/files/link/abc`, true],
  ["a same-origin path outside the file routes", "/api/auth/logout", false],
  ["an absolute one outside the file routes", `${origin}/api/auth/logout`, false],
  ["a protocol-relative URL", "//evil.test/x.png", false],
])("%s (%s) becomes an image: %s", (_name, url, isImage) => {
  const { container } = render(
    <LocaleProvider resolver={createStaticLocaleResolver()}>
      <PrimitivesProvider value={defaultPrimitives}>
        <RelatedPhotoGrid
          rows={[{ id: "r1", url }]}
          photoGrid={{ imageUrlField: "url" }}
          rowActions={undefined}
          onActionError={() => {}}
        />
      </PrimitivesProvider>
    </LocaleProvider>,
  );
  expect(container.querySelector("img")?.getAttribute("src")).toBe(isImage ? url : undefined);
});
