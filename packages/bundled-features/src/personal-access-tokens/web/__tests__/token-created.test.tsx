import { afterEach, describe, expect, test } from "bun:test";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { TokenCreated } from "../token-created.tsx";
import { mount } from "./stage.tsx";

const originalClipboard = Object.getOwnPropertyDescriptor(navigator, "clipboard");

function stubClipboard(): void {
  Object.defineProperty(navigator, "clipboard", {
    value: { writeText: async () => {} },
    configurable: true,
  });
}

afterEach(() => {
  if (originalClipboard) Object.defineProperty(navigator, "clipboard", originalClipboard);
});

const copyIn = (testId: string): void => {
  fireEvent.click(within(screen.getByTestId(testId)).getByRole("button", { name: /copy/i }));
};

describe("TokenCreated", () => {
  test("asks before closing until the token itself was copied", async () => {
    stubClipboard();
    let done = 0;
    mount(
      <TokenCreated
        created={{
          token: "kpat_secret",
          expiresAt: "2027-03-25T10:00:00Z",
          kind: "api",
          apiOrigin: "https://app.example",
          exampleQuery: "app:query:incident:list",
        }}
        onDone={() => {
          done += 1;
        }}
      />,
    );
    expect(screen.getByTestId("token-created-address").textContent).toContain(
      "https://app.example/api",
    );

    copyIn("token-created-address");
    await waitFor(() =>
      expect(
        screen.getByTestId("token-created-address").querySelector("[data-copied]"),
      ).not.toBeNull(),
    );
    fireEvent.click(screen.getByTestId("token-created-done"));
    const question = await screen.findByTestId("leave-guard-dialog");
    expect(question.textContent).toContain("Have you saved the token?");
    expect(done).toBe(0);
    fireEvent.click(screen.getByRole("button", { name: "Back to the token" }));

    copyIn("token-created-secret");
    await waitFor(() =>
      expect(
        screen.getByTestId("token-created-secret").querySelector("[data-copied]"),
      ).not.toBeNull(),
    );
    fireEvent.click(screen.getByTestId("token-created-done"));
    expect(done).toBe(1);
    expect(screen.queryByTestId("leave-guard-dialog")).toBeNull();
  });
});
