---
status: reference
verified: 2026-12-21
evidence: "packages/bundled-features/src/delivery/quiet-hours.ts; packages/bundled-features/src/delivery/jobs.ts; packages/bundled-features/src/delivery/handlers/set-quiet-hours.write.ts; packages/bundled-features/src/delivery/__tests__/delivery-waiting-mails.integration.test.ts"
---

# Quiet hours in delivery

A person can set one daily window (`from`, `to`, both `HH:MM`) with `delivery:write:set-quiet-hours`. It is stored per person in `delivery-quiet-hours`, not per tenant; no row means no quiet hours. `from` later than `to` crosses midnight.

- The window is wall-clock time in the person's zone (`users.timezone`), else the zone of the tenant that sends.
- Checked by the send job right before sending, after the preference gate. Kinds `notice` and `marketing` wait on every channel except the in-app list. `alarm`, `security`, notifications with `priority: "critical"` and notifications without a catalog entry go at once, so the collected mail does too.
- The job waits until the window ends, at most for the rest of the message's time to live; then it ends as `expired`. It looks again every 10 minutes, so a window switched off or shortened takes effect within that time. The delivery log shows `quiet_hours` while it waits.
- "Only if unread" is decided again after the wait.
- A channel that cannot defer a job sends at once.
