# Upload limits

| Limit | Value | Where |
| --- | --- | --- |
| Files in one request, and the size of each | 10, and 5 MB | `middleware/upload.ts` |
| Text taken from any file | 60,000 characters | `documents/extract.ts` |
| PDF pages | 30 | `documents/extract.ts` |
| Word: XML after decompression, all opened parts together | 4 MB | `documents/docx.ts` |
| Word: tags and attributes in one part | 100,000 | `documents/docx.ts` |
| Word: JavaScript memory of the separate process | 128 MB | `documents/docx.ts` |
| Word: reading time, after which the process is killed | 10 seconds | `documents/docx.ts` |
| Word: documents read at the same time | 1 | `documents/docx.ts` |

**A broken upload is refused as a whole.** When a request is malformed, cut short or aborted, nothing from it is saved, and the client gets `400 VALIDATION_ERROR` if it is still there.

**Word files are read in a separate process** (`documents/docx-worker.ts`), which cannot see the API's settings or keys. Only the main text and its links are opened. Images, styles, headers and macros never are. Sizes written in the archive are ignored: decompression stops when the real output reaches the limit. A DOCTYPE is refused.

The markup limit matters most. Each tag costs hundreds of bytes of memory, so a 7 KB file with 690,000 empty paragraphs once needed 1 GB. Measured on Windows, a normal file now needs about 65 MB in total, a resume of 6,000 separately formatted words 186 MB, and the worst file within the limits 278 MB. **Leave about 300 MB free beside the API.**

A file over a limit is rejected as `TOO_LONG`, and a damaged one as `CORRUPTED`. If the separate process cannot start at all, the request fails with a 500, because the document is not to blame.

PDF files have no such process yet. See [review follow-ups](review-follow-ups.md).
