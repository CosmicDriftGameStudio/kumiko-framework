# Email bounce handling with Scaleway example

<!-- show: src/feature.ts#mail-feedback -->

Scaleway reports what happened to each mail. The route in `src/feature.ts` records that report
against the delivery attempt, and a missing mailbox is blocked so no further mail goes there.

Use it when your app sends mail through Scaleway Transactional Email and you want to know which
addresses bounce. The setup at Scaleway is in the guide "Mail feedback".

```bash
docker compose up -d
bun test --config=bunfig.integration.toml --timeout=15000 samples/recipes/mail-feedback
```

The test signs a report with its own certificate, so no Scaleway account is needed.
