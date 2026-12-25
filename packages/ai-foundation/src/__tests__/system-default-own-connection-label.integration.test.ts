// The system-wide default lists only what every tenant sees. A stored value that points at the
// caller's own connection still shows that connection's name, not "Unbekannte Verbindung". Real HTTP.

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { TestUsers } from "@cosmicdrift/kumiko-framework/seeding";
import type { TestStack } from "@cosmicdrift/kumiko-testing/stack";
import { CONNECTION_OPTIONS, CREATE, setupWiringStack } from "./wiring-test-stack.ts";

type Option = { value: string; label: string };

describe("connection-options for the system-wide default", () => {
  let stack: TestStack;
  let ownConnectionId: string;

  beforeAll(async () => {
    stack = await setupWiringStack({});
    const own = await stack.http.writeOk<{ id: string }>(
      CREATE,
      { name: "OpenRouter", kind: "anthropic", apiKey: "sk-own" },
      TestUsers.systemAdmin,
    );
    ownConnectionId = own.id;
  });

  afterAll(async () => {
    await stack.cleanup();
  });

  test("an own connection held by the stored value keeps its name", async () => {
    const { rows } = await stack.http.queryOk<{ rows: Option[] }>(
      CONNECTION_OPTIONS,
      { capability: "text", selected: ownConnectionId, platformOnly: true },
      TestUsers.systemAdmin,
    );
    expect(rows.find((row) => row.value === ownConnectionId)?.label).toBe("OpenRouter");
  });
});
