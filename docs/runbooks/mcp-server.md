---
status: reference
verified: 2026-12-13
evidence: "packages/bundled-features/src/audit/token-access.ts, token-alerts.ts, personal-access-tokens/revoke-for-tenant.ts, handlers/admin-revoke-all.write.ts, mcp-server/handler.ts, framework/src/observability/standard-metrics.ts"
---

# MCP server: compromised token, switching off, reading the situation

Use this when an access token of a Kumiko app (kind "MCP", prefix `kmcp_`) may be in the wrong hands, when
MCP has to be switched off, or when someone asks what a token read. Every call and every refused call
of a token is in the access log; argument values are never stored, only the names of the arguments.

## A token may be compromised

Do the steps in this order. Step 1 comes first and does not wait for the rest.

1. **Revoke the token.** Open the tenant admin menu "Access tokens" (screen "All access tokens"), type the token's name or prefix into the
   search field "Search token name or prefix" (it also finds old tokens beyond the first page; more rows load as you scroll) and use the row action
   "Revoke token" on it.
   It is dead on the next request, also for streams that are open. Unsure which token? Use "Revoke all tokens" on
   the same screen: every token of the tenant ends at once, other tenants are untouched.
2. **See what it read.** Open "Which token read what" (tenant admin menu "Token access"). Type the token's name or prefix into the
   search field (the "Token" column shows both) and scroll back to the day it was issued; more rows load as you scroll. Each row shows when, which tool, how many rows it returned, how long it took and
   whether the call was done, failed or refused. Rows with outcome "Refused" are attempts that were blocked
   (not allowed for the token, too many calls, daily row limit, feature off).
3. **Assess personal data.** Take the tools and row counts from step 2 and decide which personal data may have left.
   Whether this is a reportable breach (GDPR Art. 33, notify the authority within 72 hours of becoming aware) is
   the operator's decision, not the framework's. Note the time you became aware of it.
4. **Issue a new token.** Mint a new MCP token for the same user on "Personal Access Tokens" (lifetime at most `mcpTokenMaxDays`,
   default 90) and put it into the client (Claude connector, n8n credential, script). The old one stays revoked.

## Switch MCP off

| Scope | How | Effect |
|---|---|---|
| One token | Revoke it ("All access tokens" or "Personal Access Tokens") | That token answers 401 on the next request |
| One tenant | "Revoke all tokens" on the admin screen, or take `personal-access-tokens` out of the tenant's tier | Every token of the tenant answers 401; switching the feature off per tier ends tokens without deleting them |
| Everything | Feature toggles: switch `mcp-server` off (the app must run with `featureToggles: true`) | `/api/mcp` refuses every call with `feature_disabled`; tokens stay valid for other routes |

A tenant that asks to be deleted loses its tokens at the moment of the request; the rows are deleted when the tenant is destroyed.

## Reading the situation

Daily row limit per user (all of their tokens together): `mcpRowBudgetPerDay` (default 10,000, resets at midnight in the tenant's time zone).
Every call reserves its worst case of rows before it runs, so the limit is never exceeded, not even by parallel calls
or several pods. A call whose result is larger than the reservation and the rest of the budget returns the tool error
`budget_exceeded` instead of the data; a refused call is answered 429 once the budget is used up. The tenant admins
(roles TenantAdmin, Admin, SystemAdmin) get an in-app message when a token is refused more than 20 times in an hour
or hits the limit: one message per token and hour of the incident.

PromQL (metrics of the MCP route; `tool` is a catalog name or empty (`''`) for an unknown tool, never client input):

```promql
# calls per minute by outcome
sum by (outcome) (rate(kumiko_mcp_calls_total[5m]))
# refused or failing share
sum(rate(kumiko_mcp_calls_total{outcome!="ok"}[5m])) / sum(rate(kumiko_mcp_calls_total[5m]))
# slow calls, 95th percentile
histogram_quantile(0.95, sum by (le, method) (rate(kumiko_mcp_call_duration_seconds_bucket[5m])))
```

LogQL (route errors; adjust the app label to your deployment):

```logql
{app="<your-app>"} |= "mcp" |~ "error|rejected"
sum by (code) (count_over_time({app="<your-app>"} |= "handler rejected" |= "mcp" [5m]))
```

## Rolling back

MCP tokens have their own prefix (`kmcp_`) and their own hash input, so a build from before this release (rollback, an
old pod during a rollout) finds no MCP token and answers 401 instead of letting it through on `/api/query`. Still:
issue the first MCP token only when no old pod runs any more.
