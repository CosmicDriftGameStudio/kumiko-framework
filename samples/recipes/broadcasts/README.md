# Sample: Broadcast messages

Shows the `broadcasts` feature: an operator writes a message to all or chosen tenants, a second operator approves it, one job hands it to delivery person by person, and one press on stop catches everything still queued.

## What you learn here

**Two people:** The person who wrote, last changed or submitted the text cannot approve it. Any change after submitting takes the message back to a draft.

**Shown count is checked:** Approval carries the recipient count the approving person saw. If the count differs at approval, nothing is approved and the new number is shown.

**Frozen list:** At approval the recipients are stored in `store_broadcast_recipients`. People who join later do not get the message.

**Stop:** One withdrawal with the subject key `broadcast:<id>:<round>` on the platform tenant catches every queued mail in every tenant. Already sent mails stay sent; in-app entries stay.

**Email opt-out stays valid:** The message is kind `notice`, category `operator-news`. Whoever switched email off still sees the app entry; the overview counts them as "only in the app".

## Feature composition

```
config, user, tenant → people and tenants
delivery + channel-in-app (+ channel-email in a real app)
broadcasts → the operator screens, the approval flow and the send job
```

## Using it: the flow of an operator console

A host needs three things: `write`, `query` and a way to see why a call was refused. The flow below is embedded from `usage.ts`. This recipe's integration test (`src/__tests__/feature.integration.test.ts`) runs it with two operators against the real dispatcher and database: the author writes and submits, is refused when approving the own text (`broadcast_same_author`), the second operator approves, and stop ends the message.

```ts file=<rootDir>/_samples/recipes-broadcasts/src/usage.ts
```
