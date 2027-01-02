/** Creating a job normally takes well under a second. */
export const CREATE_TIMEOUT_MS = 30_000;

/**
 * Stops waiting after `ms`, and rejects with a TimeoutError. The signal also ends the
 * request, but the server may have received it already, so a timeout never means that
 * nothing happened.
 */
export async function withTimeout<T>(
  run: (signal: AbortSignal) => Promise<T>,
  ms = CREATE_TIMEOUT_MS,
): Promise<T> {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  // Not the signal alone: renewing the session, which can come first, does not use it.
  const expired = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => {
      const reason = new DOMException("The server did not answer in time", "TimeoutError");
      controller.abort(reason);
      reject(reason);
    }, ms);
  });
  try {
    return await Promise.race([run(controller.signal), expired]);
  } finally {
    clearTimeout(timer);
  }
}
