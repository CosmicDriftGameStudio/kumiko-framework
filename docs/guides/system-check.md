---
status: reference
verified: 2026-10-26
evidence: "packages/bundled-features/src/readiness/feature.ts, execute-probes.ts, run-probes-job.ts, screens.ts; packages/types/src/probe.ts; packages/bundled-features/src/renderer-puppeteer-client/probe.ts; packages/bundled-features/src/inbound-mail-foundation/probe.ts; samples/apps/use-all-bundled/e2e/docs-guides.screenshots.spec.ts"
---

# System check: live probes for mail, files, mailboxes and more

An admin presses one button and sees whether mail, file storage and other services really work, not only whether the settings are filled in.

Add the feature (from `@cosmicdrift/kumiko-bundled-features/readiness`) to your app's feature list:

```ts illustration source="samples/recipes/system-check/src/feature.ts#screen" {1}
export const readinessFeature = createReadinessFeature({ nav: { order: 90 } });
```

![System check with five passed probes, one failed mailbox and the run history](/screenshots/system-check/overview.png)

## Add your own probe

A probe is a function that throws on failure. Register it inside your `defineFeature`; `ProbeFailure` comes from `@cosmicdrift/kumiko-framework/engine` and `ping` is your own check:

```ts illustration source="samples/recipes/system-check/src/feature.ts#probe" {8}
r.probe({
  name: "rate-service",
  scope: "tenant",
  cost: "free",
  area: "exchange-rates.probe.area",
  label: "exchange-rates.probe.label",
  run: async () => {
    if (!(await ping())) throw new ProbeFailure({ key: "exchange-rates.probe.down" });
    return { status: "ok", message: { key: "exchange-rates.probe.up" } };
  },
});
```

## Choose who checks and what it costs

| You want | Set |
|---|---|
| check what a tenant configured | `scope: "tenant"` |
| check a platform service (SystemAdmin only) | `scope: "system"` |
| run only when asked, because it costs money | `cost: "paid"` |
| one row per mailbox or similar | `targets` |
| a link to where the setting lives | `fixScreen` |

## What comes built in

Probes for database, cache and search index. Mounted features add mail sending, file storage, mailboxes and the PDF service.

## Details

<details>
<summary>When to use it</summary>

The config checklist of `readiness:query:status` tells an admin which settings are still empty. It cannot tell whether the SMTP password is right, the bucket accepts writes or the PDF service answers. The system check does that: every feature registers live probes with `r.probe`, an admin starts a run, and a job runs the probes and stores the results.

Use it when a tenant admin sets up mail, storage or AI on their own and needs to know "does it work now?" without asking support. Operators use the same screen to check the platform services.

</details>

<a id="mount-the-screen"></a>

<details>
<summary>Full sample: screen and own probe</summary>

```ts illustration source="samples/recipes/system-check/src/feature.ts#mount"
import { createReadinessFeature } from "@cosmicdrift/kumiko-bundled-features/readiness";
import { defineFeature, ProbeFailure } from "@cosmicdrift/kumiko-framework/engine";

export const readinessFeature = createReadinessFeature({ nav: { order: 90 } });

export const createExchangeRatesFeature = (ping: () => Promise<boolean>) =>
  defineFeature("exchange-rates", (r) => {
    r.translations({
      keys: {
        "exchange-rates.probe.area": { en: "Currencies" },
        "exchange-rates.probe.label": { en: "Exchange rate service" },
        "exchange-rates.probe.up": { en: "The service answers" },
        "exchange-rates.probe.down": { en: "The service does not answer" },
      },
    });
    r.probe({
      name: "rate-service",
      scope: "tenant",
      cost: "free",
      area: "exchange-rates.probe.area",
      label: "exchange-rates.probe.label",
      run: async () => {
        if (!(await ping())) throw new ProbeFailure({ key: "exchange-rates.probe.down" });
        return { status: "ok", message: { key: "exchange-rates.probe.up" } };
      },
    });
  });
```

The sample in `samples/recipes/system-check` mounts the screen and one own probe.

Without `nav` the feature still answers its queries and runs probes, but the screen has no sidebar entry; the app links to it itself. In a workspace app pass `nav.workspaces`, because a nav entry belongs only to the workspaces it names.

</details>

<a id="write-a-probe"></a>

<details>
<summary>All probe options and what a probe may do</summary>

A probe is a function that throws on failure and returns `ok` or `skipped` otherwise. All texts are i18n keys. The PDF client registers this one:

```ts illustration
import { ProbeFailure, type ProbeVerdict } from "@cosmicdrift/kumiko-framework/engine";

r.probe({
  name: "pdf-service",
  scope: "system",
  cost: "free",
  area: PDF_PROBE_KEYS.area,
  label: PDF_PROBE_KEYS.label,
  run: async (ctx): Promise<ProbeVerdict> => {
    const status = await probePuppeteerService(createFallbackLogger("renderer-puppeteer-client", ctx.obs.log));
    if (!status.available) throw new ProbeFailure({ key: PDF_PROBE_KEYS.unavailable });
    return { status: "ok", message: { key: PDF_PROBE_KEYS.available } };
  },
});
```

| Option | Meaning |
|---|---|
| `scope` | `"tenant"` checks something the tenant configured; `"system"` checks a platform service and runs only when a SystemAdmin starts the run |
| `cost` | `"paid"` probes run only when the admin asks for them, because they spend money (an AI call, for example) |
| `area`, `label` | columns of the results table |
| `targets` | optional: one result row per target, for example one per mailbox; each target has an `id`, a `label` and optionally an `ownerUserId` |
| `fixScreen` | screen linked from a failed row, so the admin lands where the setting lives |
| `timeoutMs` | default 10,000; a probe that runs longer fails with a timeout message |

The probe context has `db`, `registry`, `obs`, `tz` and `services` of the job, plus who started the run. It has no dispatch and no escape hatches, so a probe reads and checks but does not change data. Probe runs stay out of the tenant audit log.

</details>

<a id="what-the-admin-sees"></a>

<details>
<summary>What the admin sees: tiles, rows and history</summary>

- KPI tiles count passed, failed and not run probes of the latest run.
- Each row has a tinted pill: green for passed, red for failed, grey for not run. A failed row says what went wrong ("The mailbox rejected the stored login") and links to its `fixScreen`.
- A probe that did not run says why: "Only via “Test AI extraction”" for a paid probe, "Nothing to check" when the feature has no targets yet (no mailbox connected).
- System probe rows are visible only to SystemAdmins; a tenant admin sees the probes of their own tenant.
- The history lists earlier runs with their failure count. Opening a run shows its results:

![Detail of one system check run](/screenshots/system-check/run-detail.png)

</details>

<details>
<summary>Paid probes, mail probe and mailbox probe</summary>

Paid probes do not start with the normal run. When the app has one (the AI extraction probe of `ai-foundation`, for example), the header shows a second button next to "Start check" with the price, "Test AI extraction · about 1 cent". It starts a run that includes the paid probes. The button sits inline in the header and not in the overflow menu, because it is the only way to test the AI extraction.

The mail probe sends a test mail to the admin who started the run. A tenant without its own SMTP settings is checked against the platform sender, so the probe reports whether mail leaves the system at all.

The mailbox probe uses `targets` (one row per connected mailbox) and links failures to the mailbox list. There the admin reconnects the mailbox with a new password; see [Inbound mail](inbound-mail.md):

![IMAP connect form with server sign-in, sending and sender check sections](/screenshots/inbound-mail/connect-imap.png)

</details>

<a id="built-in-probes"></a>

<details>
<summary>Which probes register themselves</summary>

`readiness` brings probes for the database, the cache and the search index. Other features register their own when they are mounted: mail sending, file storage, connected mailboxes and the PDF service. The paid AI extraction probe comes from `@cosmicdrift/kumiko-ai-foundation`. A probe of a feature that is not mounted does not exist, so an app never shows a row it cannot pass.

</details>
