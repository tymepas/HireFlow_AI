/**
 * Runs work that must end within `ms`. When it does not, the signal is aborted and this
 * rejects with the error from `onExpired` at once, even if the work ignores the signal.
 */
export async function withDeadline<T>(
  ms: number,
  onExpired: () => Error,
  work: (signal: AbortSignal) => Promise<T>,
): Promise<T> {
  const controller = new AbortController();
  let timer: NodeJS.Timeout | undefined;
  const expired = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => {
      const error = onExpired();
      reject(error);
      controller.abort(error);
    }, ms);
  });
  try {
    return await Promise.race([work(controller.signal), expired]);
  } finally {
    clearTimeout(timer);
  }
}
