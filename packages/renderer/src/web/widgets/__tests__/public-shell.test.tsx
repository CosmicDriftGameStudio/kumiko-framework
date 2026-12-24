// PublicShell: landmarks per variant, notice bar, progress slot, centered card.
import { describe, expect, test } from "bun:test";
import { render, screen, within } from "../../__tests__/test-utils.tsx";
import { PublicShell } from "../public-shell.tsx";

const brand = <span>OFFLOT</span>;

describe("PublicShell", () => {
  test.each(["marketing", "focus", "card"] as const)(
    "%s renders the header and footer landmarks around the content",
    (variant) => {
      render(
        <PublicShell
          variant={variant}
          brand={brand}
          headerActions={<button type="button">Anmelden</button>}
          footer={<a href="/impressum">Impressum</a>}
        >
          <p>Inhalt</p>
        </PublicShell>,
      );
      const header = screen.getByRole("banner");
      within(header).getByText("OFFLOT");
      within(header).getByRole("button", { name: "Anmelden" });
      within(screen.getByRole("main")).getByText("Inhalt");
      within(screen.getByRole("contentinfo")).getByText("Impressum");
    },
  );

  test("marketing shows the notice bar above the header", () => {
    render(
      <PublicShell variant="marketing" brand={brand} notice="Kostenlos testen">
        <p>Inhalt</p>
      </PublicShell>,
    );
    const notice = screen.getByTestId("public-shell-notice");
    expect(notice.textContent).toBe("Kostenlos testen");
    expect(notice.compareDocumentPosition(screen.getByRole("banner"))).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING,
    );
  });

  test("focus puts the progress slot inside the header and keeps the task column narrow", () => {
    render(
      <PublicShell variant="focus" brand={brand} progress={<ol aria-label="Fortschritt" />}>
        <p>Schritt</p>
      </PublicShell>,
    );
    within(screen.getByRole("banner")).getByRole("list", { name: "Fortschritt" });
    expect(screen.getByRole("main").className).toContain("max-w-3xl");
  });

  test("card wraps the content in a single centered card", () => {
    render(
      <PublicShell variant="card" brand={brand}>
        <form aria-label="Anmelden" />
      </PublicShell>,
    );
    const card = screen.getByTestId("public-shell-card");
    within(card).getByRole("form", { name: "Anmelden" });
    expect(screen.getByRole("main").className).toContain("justify-center");
  });

  test("footer is omitted when no footer is given", () => {
    render(
      <PublicShell variant="marketing" brand={brand}>
        <p>Inhalt</p>
      </PublicShell>,
    );
    expect(screen.queryByRole("contentinfo")).toBeNull();
    expect(screen.queryByTestId("public-shell-notice")).toBeNull();
  });
});
