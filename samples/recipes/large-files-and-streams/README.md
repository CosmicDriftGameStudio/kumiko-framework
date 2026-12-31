# ZIP stream file export example

<!-- show: src/feature.ts#stream-to-file -->
<!-- show: src/feature.ts#zip-entries -->

A write handler packs documents into a ZIP and stores it as a file while the
archive is still being built.

## What it shows

- `createZipStream`: each entry is opened and read only when its turn comes.
- `createFileRefFromStream`: size limit and file reference for a stream.
- A test that downloads the file over HTTP.

## When to reach for it

Exports, videos or ZIPs that are too big to hold in memory. For small files,
use `createFileRefFromBytes` (see `pdf-audit-export`).

## Run the test

```bash
docker compose up -d
bun test --config=bunfig.integration.toml --timeout=15000 samples/recipes/large-files-and-streams
```
