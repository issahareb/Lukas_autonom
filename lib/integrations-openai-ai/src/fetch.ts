/**
 * `fetch` whose answer really ends when its signal does. Node sometimes forgets the signal once the first bytes of an
 * answer have arrived. Then a stopped model goes on writing, and whoever reads it waits until it is finished.
 */
export async function stoppableFetch(url: string | URL | Request, init: RequestInit = {}): Promise<Response> {
  const { signal } = init, response = await fetch(url, init);
  if (!signal || !(response instanceof Response) || !response.body) return response;
  const reader = response.body.getReader();
  let stop = () => {};
  const finish = () => signal.removeEventListener("abort", stop);
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      stop = () => {
        finish();
        controller.error(signal.reason);
        // It closes the line, so that the provider ends as well.
        reader.cancel(signal.reason).catch(() => {});
      };
      if (signal.aborted) stop(); else signal.addEventListener("abort", stop);
    },
    async pull(controller) {
      try {
        const { value, done } = await reader.read();
        if (signal.aborted) return;
        if (!done) return controller.enqueue(value);
        finish();
        controller.close();
      } catch (error) {
        finish();
        if (!signal.aborted) controller.error(error);
      }
    },
    cancel(reason) { finish(); return reader.cancel(reason); },
  }, { highWaterMark: 0 });
  return new Response(body, { status: response.status, statusText: response.statusText, headers: response.headers });
}
