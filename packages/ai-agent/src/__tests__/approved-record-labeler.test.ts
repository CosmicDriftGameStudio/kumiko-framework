import { describe, expect, test } from "bun:test";
import type { Logger } from "@cosmicdrift/kumiko-framework/logging";
import { labeledToolPayload } from "../approved-record-labeler.ts";
import type { ToolTurnPayload } from "../types.ts";

const payload: ToolTurnPayload = {
  kind: "tool",
  toolName: "create_note",
  toolCallId: "call-1",
  input: { title: "Printer" },
  handlerQn: "notes:write:create",
  ok: true,
  data: { id: "note-1" },
};

type WarnCall = { readonly message: string; readonly context: unknown };

function recordingLog() {
  const warnings: WarnCall[] = [];
  const log: Logger = {
    debug: () => {},
    info: () => {},
    error: () => {},
    warn: (message, context) => {
      warnings.push({ message, context });
    },
    child: () => log,
  };
  return { log, warnings };
}

const throwingLabeler = async (): Promise<string | undefined> => {
  throw new Error("boom");
};

describe("labeledToolPayload", () => {
  test("a throwing labeler keeps the payload without a label and logs one warning", async () => {
    const { log, warnings } = recordingLog();

    const result = await labeledToolPayload(log, throwingLabeler, payload);

    expect(result).toEqual(payload);
    expect("recordLabel" in result).toBe(false);
    expect(warnings).toHaveLength(1);
    expect(warnings[0]?.message).toBe(
      "[ai-agent] record label lookup failed, the turn has no label",
    );
    expect(warnings[0]?.context).toMatchObject({ toolCallId: "call-1" });
  });

  test("a label is added to the payload without a warning", async () => {
    const { log, warnings } = recordingLog();

    const result = await labeledToolPayload(log, async () => "Printer on floor 3", payload);

    expect(result).toEqual({ ...payload, recordLabel: "Printer on floor 3" });
    expect(warnings).toHaveLength(0);
  });

  test("no label leaves the payload as it was", async () => {
    const { log, warnings } = recordingLog();

    const result = await labeledToolPayload(log, async () => undefined, payload);

    expect(result).toBe(payload);
    expect("recordLabel" in result).toBe(false);
    expect(warnings).toHaveLength(0);
  });
});
