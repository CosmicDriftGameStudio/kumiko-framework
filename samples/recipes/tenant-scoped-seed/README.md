# Tenant seed data on signup example

<!-- show: src/feature.ts#tenant-seed -->

Every new tenant starts with two sample incidents. They are written in the transaction that
creates the tenant, so a failing seed leaves no half set up tenant behind.

Use it for a small set of starter rows. For data that every tenant shares, use
`r.referenceData`. For hundreds of rows, use a job.

```bash
docker compose up -d
bun test --config=bunfig.integration.toml --timeout=15000 samples/recipes/tenant-scoped-seed
```
