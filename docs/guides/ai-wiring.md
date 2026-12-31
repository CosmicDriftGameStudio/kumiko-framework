---
status: reference
verified: 2026-10-26
evidence: "packages/ai-foundation/src; packages/ai-agent/src; samples/recipes/ai-agent-basic"
---

# Wiring up AI

Put the AI assistant into your app, give it a model and a key, and see on screen what is still wrong.

## Add the assistant

Follow [Existing app in the AI quickstart](/en/ai/quickstart/#existing-app). The assistant also needs `tenant`, `config` and `secrets`, which a scaffolded app already has.

## Choose the model

The first source with a value wins:

| Order | Source | Set by |
| --- | --- | --- |
| 1 | **Standard models** | TenantAdmin |
| 2 | **Platform standard models** | SystemAdmin |
| 3 | environment variables | you, when you deploy |

The tenant's choice counts only with its own connection. On a platform connection the SystemAdmin's row or the environment decides.

## Platform key

The SystemAdmin ([create one](/en/quickstart/quickstart/#system-admin) in a quickstart app) stores the platform keys in **AI platform**. They are never shown again.

## Fix what the assistant says

| Reason | Fix |
| --- | --- |
| `noModelSelected` | Set a standard model. |
| `noKey` | Store the key in **AI platform**. |
| `noProviderCapable` | Mount a provider feature. |
| `modelNotAllowed` | Pick an allowed model or change the app rule. |
| `euZdrBlocked` | Clear the OpenRouter address or use the EU one. |
| `notConfigured` | Open the connection in **AI providers**. |

## Check a running installation

The **System check** (`/main/system-check`) calls the real services. See [Models and costs](/en/ai/models-and-costs/) for limits and prices.

## Details

<a id="add-the-assistant-to-an-existing-app"></a>

<a id="when-the-assistant-asks"></a>

<details>
<summary>Who this page is for, the sample and the confirm button</summary>

This guide is for the developer who deploys an app with `ai-foundation` and for the SystemAdmin who runs it. It shows how to add the assistant to an app, says where each value comes from and which screen shows what is wrong.

Follow [Existing app in the AI quickstart](/en/ai/quickstart/#existing-app): packages, features, web app, tables and model connection. The assistant also needs `tenant`, `config` and `secrets`, which a scaffolded app already has. The `ai-agent-basic` sample keeps the feature list in its own file, `src/ai-features.ts`.

[Risk levels and when the assistant asks](/en/guides/ai-agent-ready/#risk-levels-and-when-the-assistant-asks) has the rules. The card's button reads **Apply**, or **Create** when every step creates a record.

To let users allow single actions for good, pass `editEnabled: true` to `createAiAgentFeature` and mount `createAiAgentEditFeature()` from `@cosmicdrift/kumiko-ai-agent/edit` (the app needs both or does not boot). Then an admin sets **AI assistant mode** to edit on the **AI assistant** settings screen.

</details>

<a id="where-a-standard-model-comes-from"></a>

<details>
<summary>Model sources, environment variables and tenant choice</summary>

Each capability (text, images, dictation, read aloud) needs a connection and a model. The first source that has a value wins:

1. The tenant row, set by a TenantAdmin in **Standard models**.
2. The system row, set by the SystemAdmin in **Platform standard models**.
3. Environment variables of the app.
4. Nothing. The capability then reports `noModelSelected`.

The environment variables are `AI_TEXT_CONNECTION`, `AI_TEXT_MODEL`, `AI_IMAGE_CONNECTION`, `AI_IMAGE_MODEL`, `AI_TRANSCRIPTION_CONNECTION` and `AI_TRANSCRIPTION_MODEL`. Read aloud has no environment variable; set it on one of the two screens. A connection value looks like `platform:openrouter` for a platform connection or is the id of a tenant's own connection.

A tenant that stays on a platform connection cannot change the model or the effort. It gets what the system row or the environment says. To pick its own model, the tenant first adds a connection of its own in **AI providers**.

</details>

<a id="euzdr"></a>

<details>
<summary>Keys, model catalogs and EU/ZDR</summary>

The SystemAdmin stores the platform keys in **AI platform** (Anthropic, OpenAI compatible, OpenRouter). The keys live as secrets of the system tenant and are never shown again. Without a key the platform connection is missing from every list. A reference to a platform connection without a key reports `noKey`.

The platform catalogs load on boot and on **Refresh now** in the platform row of **AI providers**. Only the SystemAdmin sees that button on platform rows.

With `enforceEuZdr: true` every connection must run on an EU endpoint with zero data retention. When the OpenRouter address in **AI platform** is empty, the platform uses `https://eu.openrouter.ai/api/v1` on its own; there is nothing to set. An address you enter yourself must lie on one of the `euZdrEndpoints` (default `https://eu.openrouter.ai`). Any other address stays refused, and the provider list says so. Under this policy dictation is not live, and read aloud is refused because its request cannot carry the routing.

</details>

<a id="what-the-assistant-says"></a>

<details>
<summary>Each reason explained, who sees which button and your own screens</summary>

When text is not usable, the assistant shows a notice with a reason:

| Reason | Meaning | Fix |
| --- | --- | --- |
| `noModelSelected` | No connection or model for text in any of the sources above. | Set one in a standard models screen or in the environment. |
| `noKey` | The chosen platform connection has no key. | Store the key in **AI platform**. |
| `noProviderCapable` | No mounted provider can do text. | Mount a provider feature in the app. |
| `modelNotAllowed` | The app limits which models a tenant may use on the platform key (`resolvePlatformModels`, often by plan), and this model is not among them. | Pick an allowed model or change the app rule. |
| `euZdrBlocked` | EU/ZDR is required and the address is not an EU endpoint. | Clear the OpenRouter address or use the EU one. |
| `notConfigured` | The connection is set up only in part. | Open the connection in **AI providers**. |

The button opens the screen where the reason can be fixed. A SystemAdmin goes to **AI platform** for `noKey` and `euZdrBlocked` and to **Platform standard models** for every other reason. A TenantAdmin goes to **Standard models**; for `noKey` and `euZdrBlocked` on a platform connection the text says the operator has to fix it, and with `noKey` it adds that the tenant can pick another connection there. Other users only read that an admin has to set this up.

App screens that use AI show the same notice with `useTextSetupGap(enabled)` and `<AgentSetupNotice gap={gap} />` from `@cosmicdrift/kumiko-ai-agent/web`. The hook returns `null` when text works, otherwise a `TextSetupGap` with `reason` and `adminCanFix`.

</details>

<a id="what-the-provider-list-says"></a>

<details>
<summary>Problems shown in the provider list</summary>

**AI providers** shows a problem column next to the status. Every load checks a platform row against the current settings, so an address refused under EU/ZDR shows up without a refresh. A platform slot with a key but an invalid address appears only for the SystemAdmin, with `endpointInvalid`. A slot without a key does not appear at all. A TenantAdmin sees problems of platform rows worded as something the operator has to fix. The reasons are fixed texts and never contain the key:

| Problem | Meaning |
| --- | --- |
| `euZdrEndpointNotAllowed` | EU/ZDR is required, the address is not an EU endpoint. |
| `keyMissing` | No key stored. |
| `keyRejected` | The provider answered 401 or 403. |
| `endpointInvalid` | The address is not a valid public URL or an origin the operator allowed in `KUMIKO_AI_ALLOWED_PRIVATE_ENDPOINTS`. |
| `unreachable` | The provider could not be reached. |
| `listingFailed` | The model list could not be loaded for another reason. |

</details>

<a id="who-uses-which-screen"></a>

<details>
<summary>Screens, roles and nav entries</summary>

| Screen | Role | Purpose |
| --- | --- | --- |
| **AI platform** | SystemAdmin | Platform keys, addresses, monthly limits (one value for every tenant). |
| **Platform standard models** | SystemAdmin | Default models for every tenant without its own choice. |
| **AI providers** | TenantAdmin, SystemAdmin | Own connections, status and problem of every connection. |
| **Standard models** | TenantAdmin | The tenant's own choice. |

An app that has a platform workspace adds the nav entry `PLATFORM_STANDARD_MODELS_NAV_QN` to it. The screen ids for links are `PLATFORM_STANDARD_MODELS_SCREEN_ID` and `STANDARD_MODELS_SCREEN_ID` from `@cosmicdrift/kumiko-ai-foundation/web`.

</details>

<a id="checking-a-running-installation"></a>

<details>
<summary>Probes of the system check and the AI calls log</summary>

The framework's **System check** (`/main/system-check`) runs probes against the real services. `ai-foundation` adds these:

| Probe | Scope | What it checks |
| --- | --- | --- |
| `ai-connections` | tenant, free | Every connection of the tenant answers and lists models. |
| `ai-standard-models` | tenant, free | Each standard model is offered by its connection and allowed for the tenant's tier. |
| `ai-platform-connections` | system, free | The platform connections with a key. |
| `ai-extract-test-invoice` | tenant, paid | Extracts a test invoice and compares supplier, date and total. It has its own button, "Test AI extraction · about 1 cent", and skips tenants on the platform connection. |

Failure texts reuse the reasons of the provider list above.

**AI calls** shows every model call of the tenant with tokens and cost. `createAiFoundationFeature({ aiCalls: { costs: "hidden" } })` removes the costs for every caller; `handlerLabels` names the app's handlers in the "Function" column.

See [Models and costs](/en/ai/models-and-costs/) for limits and prices, and [The Assistant](/en/ai/assistant/) for modes and approvals.

</details>
