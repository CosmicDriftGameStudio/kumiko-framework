---
"@cosmicdrift/kumiko-framework": patch
---

createZipStream writes entries with `open` as streams (data descriptor, no buffering), so large files no longer have to fit into memory.

<!-- kumiko-changes
feature: framework
type: improvement
title: createZipStream can stream large entries
detail: A ZipEntry can carry open() returning a ReadableStream or bytes instead of data. Such entries are written with general-purpose bit 3 and a data descriptor while they are read, one after another and without buffering. Entries with data behave as before. A source that throws aborts the archive with its error.
-->
