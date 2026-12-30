# Send letters by post from an app example

Send letters by post from an app. `letter-foundation` owns approval, pricing, handover to the provider, polling and the monthly budget. The app only calls `sendLetter` from its own write handler.

## What you learn here

- `sendLetter(ctx, input)` runs in the caller's transaction and always creates the letter in `awaiting-approval`. Nothing leaves the system before a user with the `LetterApprover` role approves it.
- The idempotency key decides whether a call creates a letter. The same key returns the same letter with `created: false`.
- `schriftform` is rejected unless the caller passes `formRiskAcknowledged: true`.
- The monthly budget is 0 until a privileged user sets `monthlyCostLimitCents` (an amount in euros in the settings mask). Without it `approve` refuses the letter with `letter_monthly_limit_not_covered` and the letter keeps waiting. A budget lowered after approval fails the handover with reason `monthly-limit`.
- The test drives `letter-provider-inmemory` through `letterSimulator`. Production mounts `letter-provider-letterxpress`; the app code does not change.

## Feature composition

```
config, tenant-lifecycle, files, cap-counter   (required by letter-foundation)
letter-foundation                              (state machine, approval, handover jobs)
letter-provider-inmemory                       (scriptable provider)
statements  <- this sample                     (the app-side caller)
```

## Run the test

Needs the local Postgres and Redis from `docker compose up -d`.

```
bun test --config=bunfig.integration.toml samples/recipes/letter-foundation
```

The stack clock is manual: the test advances it past the handover hold time and past the simulator's delivery time, so it never sleeps.
