# Upload limits

| Limit | Value | Where |
| --- | --- | --- |
| Files in one request, and the size of each | 10, and 5 MB | `middleware/upload.ts` |
| Text taken from any file | 60,000 characters | `documents/isolated.ts` |
| PDF: pages | 30 | `documents/isolated.ts` |
| Word: XML after decompression, all opened parts together | 4 MB | `documents/isolated.ts` |
| Word: tags and attributes in one part | 100,000 | `documents/isolated.ts` |
| Reader: total memory of the process | 300 MB | `documents/isolated.ts` |
| Reader: JavaScript objects, as part of that total | 128 MB | `documents/isolated.ts` |
| Reader: time for one document | 10 seconds | `documents/isolated.ts` |
| Reader: documents read at once, PDF and Word together | 1 | `documents/isolated.ts` |
| Reader: documents waiting | 8 | `documents/isolated.ts` |

**A broken upload is refused as a whole.** When a request is malformed, cut short or aborted, nothing from it is saved, and the client gets `400 VALIDATION_ERROR` if it is still there.

## The reader

**PDF and Word files are read in a separate process** (`documents/document-worker.ts`), started for one document and stopped after it. It cannot see the API's settings or keys. Text files need no reader.

Two memory limits are needed. Node.js can limit JavaScript objects, but decompressed data is not part of that limit. So a second thread in the reader checks the total every 10 milliseconds and stops the process. It is a check, not a wall: memory can pass the limit for a moment. In the tests below it did not.

**Word:** only the main text and its links are opened. Images, styles, headers and macros never are. Sizes written in the archive are ignored: decompression stops when the real output reaches the limit. A DOCTYPE is refused. Tags have their own limit because each one costs hundreds of bytes.

**PDF:** pages are read one at a time, and reading stops at the first page with too much text.

**The page count is checked.** A PDF says how many pages it has, but that number can be wrong, and the pages beyond it would be missing without a sign. So the reader walks the real page tree first:

- The limit of 30 pages applies to the real number.
- A file with more pages than it declares is refused as `CORRUPTED`. So is one whose page tree is damaged, or uses the same page twice.
- Each page that is read must be the next one in the tree. Otherwise wrong counts inside the tree could cancel out, and one page would be read twice instead of another.
- A file that declares too many pages is read in full, because nothing is missing.

The walk uses the PDF library's own code, which is not part of its public interface. If an update removes it, every PDF is refused and the tests in `documents.test.ts` fail, so it cannot go unnoticed.

| What happened | Result for that file |
| --- | --- |
| Over a limit, or the reader was stopped | `TOO_LONG` |
| Damaged, or password-protected | `CORRUPTED`, or `ENCRYPTED` |
| Too many documents waiting, or the reader could not start | `BUSY`. Trying again can work. The server log says why |

The other files in the request are not affected, and the API keeps answering.

## When the client disconnects

The upload is cancelled, so that nobody else waits for work that nobody wants:

- A document that is being read is given up. Its process is stopped, and the next document starts only after that process has ended.
- A waiting document leaves the queue at once, and the other files of the request are not started.
- A file that was stored but not saved in the database yet is removed.
- Files that were already saved stay. Uploading them again is safe, and reports `DUPLICATE`.

`routes/endpoint.ts` gives every handler a `signal` for this. It follows the response, because a request also closes normally, as soon as its body has been read.

A client that stays connected still has its turn. A document that needs the full 10 seconds makes the others wait for that long, and a request can hold several such documents. They take turns with other requests.

## Measured

On Windows with Node.js 24, on 2 January 2027. Times include starting the reader. Linux will differ somewhat.

| File | Result | Time | Reader, total memory | Longest pause in the API |
| --- | --- | --- | --- | --- |
| PDF, 1 page | Read | 0.2 s | 79 MB | 19 ms |
| PDF, 30 full pages | Read | 0.2 s | 87 MB | 18 ms |
| PDF, 5 MB, mostly not text | Read | 0.3 s | 110 MB | 18 ms |
| Word, ordinary | Read | 0.4 s | 76 MB | 16 ms |
| Hostile PDF, 204 KB with 100 MB of text inside | `TOO_LONG` | 10 s | Under the limit | 26 ms. It was 11.5 seconds before |
| Hostile PDF, 408 KB with 200 MB of drawing inside | `TOO_LONG` | 0.8 s | Stopped at 299 MB | 18 ms |

## Memory the server needs

| Part | Memory |
| --- | --- |
| The API when idle | About 100 MB. Measured at 95 MB without a database connection |
| The reader, at most one | Up to 300 MB |
| Each upload request in progress | Up to 51 MB, because files are held in memory until they are saved |

- **512 MB is the minimum.** It is enough for a demo where one person uploads at a time.
- **Use 1 GB when several people upload at once.** The number of simultaneous upload requests is not limited.

If the server has less, lower `maxTotalMegabytes`. Ordinary resumes need about 110 MB.
