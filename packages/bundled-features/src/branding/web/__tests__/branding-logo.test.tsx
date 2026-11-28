import { beforeEach, describe, expect, mock, test } from "bun:test";
import { mockModuleForFile } from "@cosmicdrift/kumiko-testing/helpers/mock-module";
import { render } from "@testing-library/react";
import { BRANDING_LOGO_ROUTE, BRANDING_TOKENS_QUERY_QN } from "../../constants.ts";

let tokens: { logoFile: string } = { logoFile: "" };
const useQuerySpy = mock((_type: string, _payload: unknown) => ({
  data: tokens,
  loading: false,
  error: null,
}));
let hasDispatcher = true;

mockModuleForFile("@cosmicdrift/kumiko-renderer", await import("@cosmicdrift/kumiko-renderer"), {
  useQuery: useQuerySpy,
  useOptionalDispatcher: () => (hasDispatcher ? {} : undefined),
});

const { BrandingLogoTile, brandingAuthShell } = await import("../branding-logo.tsx");

const FILE_ID = "5f1c2d3e-4a5b-4c6d-8e7f-0123456789ab";

beforeEach(() => {
  tokens = { logoFile: "" };
  hasDispatcher = true;
  useQuerySpy.mockClear();
});

describe("BrandingLogoTile", () => {
  test("without a logoFile it shows the letter", () => {
    const { container } = render(<BrandingLogoTile letter="K" />);
    expect(container.textContent).toBe("K");
    expect(container.querySelector("img")).toBeNull();
    expect(useQuerySpy.mock.calls[0]?.[0]).toBe(BRANDING_TOKENS_QUERY_QN);
  });

  test("with a logoFile it shows an img keyed by the file id", () => {
    tokens = { logoFile: FILE_ID };
    const { container } = render(<BrandingLogoTile letter="K" />);
    expect(container.querySelector("img")?.getAttribute("src")).toBe(
      `${BRANDING_LOGO_ROUTE}?v=${FILE_ID}`,
    );
    expect(container.textContent).toBe("");
  });
});

describe("brandingAuthShell", () => {
  test("shows the logo above the card only when one is set", () => {
    const withoutLogo = render(<>{brandingAuthShell(<div data-testid="card">card</div>)}</>);
    expect(withoutLogo.container.querySelector("img")).toBeNull();
    expect(withoutLogo.getByTestId("card").textContent).toBe("card");
    withoutLogo.unmount();

    tokens = { logoFile: FILE_ID };
    const withLogo = render(<>{brandingAuthShell(<div data-testid="card">card</div>)}</>);
    const children = Array.from(withLogo.container.firstElementChild?.children ?? []);
    expect(children[0]?.tagName).toBe("IMG");
    expect(children[0]?.getAttribute("src")).toBe(`${BRANDING_LOGO_ROUTE}?v=${FILE_ID}`);
    expect(children[1]?.getAttribute("data-testid")).toBe("card");
  });

  test("without a dispatcher only the card renders", () => {
    hasDispatcher = false;
    tokens = { logoFile: FILE_ID };
    const { container } = render(<>{brandingAuthShell(<div data-testid="card">card</div>)}</>);
    expect(container.querySelector("img")).toBeNull();
    expect(container.querySelector("[data-testid=card]")).not.toBeNull();
  });
});
