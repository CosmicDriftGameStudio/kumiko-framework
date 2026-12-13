// @runtime test
// Shared by the MCP flow server and spec; plain constants, no framework imports.
export const RUN_TOKEN_ALERTS_ROUTE = "/api/e2e/run-token-alerts";
export const TENANT_ADMIN_NAME = "Sabine Berger";
export const MCP_OWNER = {
  email: "jonas.weber@autohaus-berger.example",
  password: "jonas-pass-2026",
  displayName: "Jonas Weber",
} as const;
