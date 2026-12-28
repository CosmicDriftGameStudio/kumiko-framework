# @cosmicdrift/kumiko-ai-agent

An assistant inside your Kumiko app that answers from its data and proposes changes for approval.

MIT, part of [Kumiko](https://github.com/CosmicDriftGameStudio/kumiko-framework). [Wiring guide](https://github.com/CosmicDriftGameStudio/kumiko-framework/blob/main/docs/guides/ai-wiring.md).

Tool-loop agent core. It provides the conversation and turn entities, the streamed tool loop, an `ask_user` clarification step and approve or reject of proposed writes. Mount it to add an assistant to an app. It requires `ai-foundation`, `prompt-store`, `tenant` and `cap-counter`.

## Install

```bash
bun add @cosmicdrift/kumiko-ai-agent
```

Mount `aiAgentUserDataFeature` and `promptStoreUserDataFeature` (from `@cosmicdrift/kumiko-prompt-store`) with the features. They cover export and erasure of personal data, and an app with `user-data-rights` does not boot without them.

## Exports

- `.`: `createAiAgentFeature(options)`, `createAiAgentAttachmentsFeature(options)`, user and tenant data features, attachment helpers.
- `./web`: React screens for the assistant.
- `./edit`: `createAiAgentEditFeature()`, direct edit mode for the agent.
- `./template-preview`: `createTemplateRecordPreviewFeature()`.
- `./template-preview/web`: client side of the template preview.
- `./template-import`: `createTemplateImportFeature()`, rebuilds a document template from an attached PDF or image.

## Usage

```ts
import { aiAgentUserDataFeature, createAiAgentFeature } from "@cosmicdrift/kumiko-ai-agent";

export const features = [
  createAiAgentFeature({ tokenMeterCapName: "aiTokens" }),
  aiAgentUserDataFeature,
];
```

All options are optional. `"aiTokens"` is the app's own cap name. Without `editEnabled`, every assistant write waits for user confirmation, except writes with `agent.effect: "proposal"`: they run at once and must therefore only change a suggestion a human still approves.

`slashCommands` lists commands the input offers after "/". Each one opens a screen or form directly, without a model call, and shows only while the agent could run that action for the user:

```ts
createAiAgentFeature({
  slashCommands: [
    {
      id: "plan-handover",
      label: "visits:slash.plan-handover",
      description: "visits:slash.plan-handover-hint",
      action: { kind: "open_form", handlerQn: "visits:write:plan-handover" },
    },
    {
      id: "open-visits",
      label: "visits:slash.open-visits",
      action: {
        kind: "navigate",
        screenId: "visits:screen:visit-list",
        params: { status: "open" },
      },
    },
  ],
});
```

## Open the assistant from a button

The client action `ai-agent:ask` (`AI_AGENT_ASK_CLIENT_ACTION` from `./web`) opens the panel with a question. It takes `{ prompt, send? }`: `prompt` goes into the composer below any text the user already typed, and `send: true` sends it right away. As a RowAction the payload is picked from the row (`RowActionClientAction.payload` is `pick` or `map`, no literals), so the row needs a field that holds the question:

```ts
{
  kind: "clientAction",
  id: "ask-gap",
  label: "events:gap.ask",
  action: AI_AGENT_ASK_CLIENT_ACTION,
  payload: { map: { prompt: "askPrompt" } },
}
```

Client code can pass a literal prompt: look up `AI_AGENT_ASK_CLIENT_ACTION` in the app's client-action registry and call it with `{ prompt, send: true }`.

## Ask the user from a tool result

A query handler exposed to the agent can return `askUser: { question, options }` next to its data. There the model decides: when it answers in plain text, the loop adds a clarify turn with that question and the options as buttons, so the user clicks instead of typing. If the model calls `ask_user` itself, its question wins and the tool's is dropped. The newest valid `askUser` of the turn counts. `question` is 1 to 500 characters, `options` are 1 to 8 non-empty strings of at most 200 characters. An invalid field is ignored and logged. The answer arrives as the next user message, as with `ask_user`. This holds for streamed and background turns.

A write handler can ask too: `return { isSuccess: true, data: { askUser: { question, options } } }` without writing any events. The agent then stops at once with a clarify turn, without another model round. A write that ran immediately skips the remaining calls of its round; in an approved plan the remaining steps do not run. The question is stored with the tool turn and survives a reload. The answer arrives as the next user message and the model calls the handler again, so give it an optional input field the answer fits into. That new call needs the normal approval again, and the agent never re-runs a write by itself. A handler asks before it writes: whatever it commits before returning the question stays committed.

## Run without a session

`runBackgroundAgentTurn(ctx, input)` lets an app job (a nightly run as the member) have the assistant prepare a draft for one member. The result is a saved conversation of that member with an open proposal. Nothing is executed, and tool reads run as the member (their roles and claims, resolved like a login): every write and every query that needs approval becomes a proposal, whatever "always allow" rules the member set and whatever the tenant mode, and `navigate`, `open_form` and `ask_user` are not offered to the model. The member opens the conversation in the normal assistant and approves or rejects there.

```ts
const result = await runBackgroundAgentTurn(ctx, {
  memberId, // the member; roles and claims are resolved from their membership in the tenant of `ctx`
  conversationId, // chosen by the job, deterministic per piece of work
  locale: "de", // the member's language; sets the session locale and the reply language
  title: "Rent reminder draft",
  prompt: "Prepare the reminder for the overdue tenants.",
  appContextFocus: { entityName: "contract", recordId },
});
```

The calling handler needs `escapeHatch: { reason, grants: ["systemIdentity"] }` (or `r.systemScope()`): the run resolves the member's membership and claims through the identity-switch gate.

`result.status` is one of:

- `prepared` with `conversationId` and `proposalOpen` (false when the model only answered in text)
- `already_prepared`: the conversation already holds an answer or proposal, so nothing ran; a run that died after saving only its prompt is run again by the next call
- `cap_exhausted`: the monthly `ai-agent.tokens` budget is used up; refused before any model call. A cap hit during the loop leaves the saved prompt, which the next call picks up again. A parallel call for the same `conversationId` saves no second answer and reports `already_prepared`, but both may run the model, so start them one after another
- `failed` with a `reason` code, e.g. `title_missing`, `locale_missing`, `member_not_active`, `member_not_allowed`, `agent_not_mounted`, or the error code of a missing provider setup or the reason of the run's error turn, e.g. `agent.provider_error` (`BACKGROUND_TURN_FAILURES` lists the fixed reasons)

The run uses the same provider path as the panel, so the tenant's data policy (EU/ZDR) applies, and its tokens count against the agent cap and `tokenMeterCapName`. A tenant in `read-only` mode gets no proposals.

Conversations created this way carry `origin: "background"` (older rows are chat conversations). The query `ai-agent:query:background-prepared` (`BACKGROUND_PREPARED_QN`) returns the caller's own such conversations that still have an undecided proposal, newest first, as `{ conversationId, title, preparedAt }`; only the newest 200 background conversations are checked. It adds the nullable column `origin` to `ai_agent_conversations`; apps generate the migration after the update.

## License

MIT, see [LICENSE](./LICENSE).
