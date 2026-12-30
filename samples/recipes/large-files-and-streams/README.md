# ZIP stream file export example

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
bun test samples/recipes/large-files-and-streams
```
