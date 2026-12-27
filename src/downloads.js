// Two plain requests for the same file share one download. Each caller gets its own copy of the reply.
export function shareDownloads(fetchFile) {
  const running = new Map();

  async function fetch(input, init) {
    const plain = (typeof input === 'string' || input instanceof URL)
      && (!init?.method || init.method === 'GET')
      && !init?.signal
      && !new Headers(init?.headers).has('range');
    if (!plain) return fetchFile(input, init);

    const url = String(input);
    if (!running.has(url)) {
      const reply = fetchFile(input, init);
      running.set(url, reply);
      // A failed request is forgotten, so the next one tries again.
      reply.then((res) => { if (!res.ok) running.delete(url); }, () => running.delete(url));
    }
    return (await running.get(url)).clone();
  }

  return { fetch, clear: () => running.clear() };
}
