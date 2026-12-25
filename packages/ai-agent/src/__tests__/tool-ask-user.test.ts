import { describe, expect, test } from "bun:test";
import type { Logger } from "@cosmicdrift/kumiko-framework/logging";
import {
  askUserOfCapturedWrite,
  dataWithAskUser,
  latestToolResultAskUser,
} from "../tool-ask-user.ts";
import type { CapturedWrite } from "../tool-dispatcher.ts";
import type { ToolTurnPayload } from "../types.ts";

function toolTurn(toolName: string, data: unknown): ToolTurnPayload {
  return { kind: "tool", toolCallId: `call-${toolName}`, toolName, input: {}, ok: true, data };
}

const validAskUser = (question: string) => ({ askUser: { question, options: ["A", "B"] } });

describe("latestToolResultAskUser", () => {
  test("takes the newest valid askUser of the round and names the tool of a malformed one", () => {
    const warnings: { message: string; context: unknown }[] = [];
    const log: Logger = {
      warn: (message, context) => void warnings.push({ message, context }),
      info() {},
      error() {},
      debug() {},
      child: () => log,
    };

    const latest = latestToolResultAskUser(
      [
        toolTurn("first-tool", validAskUser("Older?")),
        toolTurn("second-tool", validAskUser("Newer?")),
        toolTurn("broken-tool", { askUser: { question: "Broken?", options: [] } }),
      ],
      log,
    );

    expect(latest).toEqual({ question: "Newer?", options: ["A", "B"] });
    expect(warnings).toEqual([
      {
        message: "[ai-agent] ignored an invalid askUser in a tool result",
        context: { toolName: "broken-tool", fields: ["options"] },
      },
    ]);
  });

  test("ignores the data of a failed tool call", () => {
    const failed: ToolTurnPayload = { ...toolTurn("failed-tool", validAskUser("No?")), ok: false };
    expect(latestToolResultAskUser([failed], undefined)).toBeUndefined();
  });
});

describe("askUserOfCapturedWrite", () => {
  const warnings: unknown[] = [];
  const log: Logger = {
    warn: (_message, context) => void warnings.push(context),
    info() {},
    error() {},
    debug() {},
    child: () => log,
  };

  test("reads a valid askUser of a successful write", () => {
    const written = {
      isSuccess: true,
      data: { askUser: { question: " Which? ", options: ["A"] } },
    } as const;
    expect(askUserOfCapturedWrite(written, "write-tool", log)).toEqual({
      question: "Which?",
      options: ["A"],
    });
  });

  test("logs an invalid askUser with the tool and returns nothing", () => {
    const written = {
      isSuccess: true,
      data: { askUser: { question: "", options: ["A"] } },
    } as const;
    expect(askUserOfCapturedWrite(written, "write-tool", log)).toBeUndefined();
    expect(warnings).toEqual([{ toolName: "write-tool", fields: ["question"] }]);
  });

  test("returns nothing without the field, without data or after a failure", () => {
    expect(
      askUserOfCapturedWrite({ isSuccess: true, data: { id: "1" } }, "t", log),
    ).toBeUndefined();
    expect(askUserOfCapturedWrite({ isSuccess: true, data: undefined }, "t", log)).toBeUndefined();
    expect(askUserOfCapturedWrite(undefined, "t", log)).toBeUndefined();
    const failed: CapturedWrite = {
      isSuccess: false,
      error: { code: "x", httpStatus: 422, i18nKey: "x", message: "x" },
    };
    expect(askUserOfCapturedWrite(failed, "t", log)).toBeUndefined();
  });
});

describe("dataWithAskUser", () => {
  const askUser = { question: "Q?", options: ["A"] };

  test("adds only the parsed askUser to the tool data", () => {
    expect(dataWithAskUser({ id: "1" }, askUser)).toEqual({ id: "1", askUser });
    expect(dataWithAskUser(undefined, askUser)).toEqual({ askUser });
    expect(dataWithAskUser([1], askUser)).toEqual({ result: [1], askUser });
  });

  test("leaves the data alone without an askUser", () => {
    expect(dataWithAskUser({ id: "1" }, undefined)).toEqual({ id: "1" });
  });
});
