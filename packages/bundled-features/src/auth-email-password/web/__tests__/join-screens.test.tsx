import { beforeEach, describe, expect, test } from "bun:test";
import { createMockDispatcher, type MockDispatcher } from "@cosmicdrift/kumiko-renderer/testing";
import { screen, waitFor } from "@testing-library/react";
import { makeJoinLinkPanel } from "../join-link-panel.tsx";
import { JoinScreen } from "../join-screen.tsx";
import { answerWith, installFetchMock, jsonResponse } from "./fetch-mock.ts";
import {
  clickButton,
  fillIn,
  openAddress,
  renderWithProviders,
  signedOutSession,
} from "./test-utils.tsx";

installFetchMock();

const ok = (data: unknown) => ({ isSuccess: true as const, data });

function mount(ui: React.ReactElement, dispatcher: MockDispatcher): void {
  renderWithProviders(ui, { dispatcher, session: signedOutSession() });
}

describe("the public join page", () => {
  beforeEach(() => {
    answerWith(() => jsonResponse({}, 401));
    openAddress("/join?token=tok-1");
  });

  test("sends name and email and says what happens next", async () => {
    const dispatcher = createMockDispatcher({
      query: () => ok({ companyName: "SV Blau-Weiß" }),
    });
    mount(<JoinScreen />, dispatcher);

    await waitFor(() => screen.getByLabelText(/^Name/));
    fillIn(/^Name/, "Anna Berger");
    fillIn(/^Email/, "anna@example.com");
    clickButton("Send request");

    await waitFor(() => expect(screen.queryByRole("button")).toBeNull());
    expect(dispatcher.sent).toEqual([
      {
        type: "auth-join-link:write:join-request",
        payload: { token: "tok-1", name: "Anna Berger", email: "anna@example.com" },
      },
    ]);
  });

  test("a link that no longer works offers no form", async () => {
    const dispatcher = createMockDispatcher({
      query: () => ({
        isSuccess: false,
        error: {
          code: "validation_error",
          httpStatus: 400,
          i18nKey: "auth.errors.invalidJoinLink",
          message: "",
          details: { reason: "invalid_join_link" },
        },
      }),
    });
    mount(<JoinScreen />, dispatcher);

    await waitFor(() => screen.getByRole("link"));
    expect(screen.queryByLabelText(/^Name/)).toBeNull();
  });
});

describe("the join link on the team page", () => {
  const Panel = makeJoinLinkPanel();
  const anna = { id: "r1", name: "Anna Berger", email: "anna@example.com", version: 1 };

  test("letting someone in removes the row and confirms the mail", async () => {
    let requests = [anna];
    const dispatcher = createMockDispatcher({
      query: () => ok({ link: { token: "abc", role: "User" }, roles: ["User"], requests }),
      write: () => {
        requests = [];
        return ok({ kind: "invited" });
      },
    });
    mount(<Panel entityName="" entityId={null} />, dispatcher);

    await waitFor(() => screen.getByText("Anna Berger"));
    clickButton("Let in");

    await waitFor(() => expect(screen.queryByTestId("join-requests")).toBeNull());
    expect(document.body.textContent).toContain("Anna Berger gets an email now.");
    expect(document.body.textContent).toContain("/join?token=abc");
  });

  test("without a link it offers to create one for the chosen role", async () => {
    const dispatcher = createMockDispatcher({
      query: () => ok({ link: null, roles: ["User"], requests: [] }),
    });
    mount(<Panel entityName="" entityId={null} />, dispatcher);

    await waitFor(() => screen.getByTestId("join-link"));
    clickButton("Create link");

    await waitFor(() =>
      expect(dispatcher.sent).toEqual([
        { type: "auth-join-link:write:join-link-create", payload: { role: "User" } },
      ]),
    );
  });
});
