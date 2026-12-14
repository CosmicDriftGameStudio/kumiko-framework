// @runtime test
// MCP token flow: the stock dev app plus the MCP route, a second user and a job trigger
// (e2e-mcp/server.ts). Not part of the CI e2e list; run it by hand, see the `mcp-flow` script.
// E2E_CHROMIUM_EXECUTABLE points Playwright at an installed Chromium when its own download is missing.
import { defineAppE2eConfig, PLAYWRIGHT_DEMO_ENV } from "@cosmicdrift/kumiko-testing/e2e";
import { E2E_PORTS } from "../../e2e/e2e-ports";

const executablePath = process.env["E2E_CHROMIUM_EXECUTABLE"];

export default defineAppE2eConfig({
  port: E2E_PORTS["framework/use-all-bundled-mcp"],
  env: PLAYWRIGHT_DEMO_ENV,
  locale: "de-DE",
  testDir: "./e2e-mcp",
  serverEntry: "e2e-mcp/server.ts",
  ...(executablePath !== undefined &&
    executablePath !== "" && { launchOptions: { executablePath } }),
});
