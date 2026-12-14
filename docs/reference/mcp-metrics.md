---
status: reference
verified: 2026-12-13
evidence: "kumiko-framework#4554; observability/standard-metrics.ts, mcp-server/handler.ts"
---

# MCP metrics

| Metric | Type | Labels |
| --- | --- | --- |
| `kumiko_mcp_calls_total` | counter | `method`, `tool`, `outcome` |
| `kumiko_mcp_call_duration_seconds` | histogram | `method` |
| `kumiko_mcp_audit_write_failures_total` | counter | `kind` |

`method` is one of `initialize`, `notifications/initialized`, `ping`, `tools/list`, `tools/call`, `resources/list`, `resources/read`, or `unknown`. `tool` is a name from the catalog, empty for other methods. `outcome` is one of `ok`, `tool_error`, `invalid`, `unknown_tool`, `denied`, `feature_disabled`, `timeout`, `error`.

`kumiko_mcp_audit_write_failures_total` counts failed writes to the token access log (the call itself is not affected). `kind` is `access` or `rejection`. A rising count means the access log is going blind: alert on any increase.

Alert on `timeout` and `error` rates, and on a rise of `denied` for one tool.
