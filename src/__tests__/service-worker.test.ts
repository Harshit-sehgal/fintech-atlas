import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Runs the real public/sw.js source against small fakes of the worker globals,
// so these tests describe what a visitor gets on a slow or stalled connection.

const source = readFileSync(resolve(process.cwd(), "public/sw.js"), "utf8");
const CACHE_NAME = /const CACHE_NAME = "([^"]+)"/.exec(source)![1];
const ORIGIN = "https://atlas.test";
const PAGE = `${ORIGIN}/companies/stripe/`;
const SCRIPT = `${ORIGIN}/_next/static/chunks/app.js`;
const STYLE = `${ORIGIN}/_next/static/chunks/app.css`;
const PATIENCE_MS = 2000;

const pageHtml = (label: string) =>
  `<html><head><link rel="stylesheet" href="/_next/static/chunks/app.css" data-precedence="next"/>` +
  `<script src="/_next/static/chunks/app.js" async=""></script>` +
  `<script src="/_next/static/chunks/polyfill.js" noModule=""></script></head><body>${label}</body></html>`;

type Entry = string | { url: string };
const urlOf = (entry: Entry) => (typeof entry === "string" ? entry : entry.url);

class FakeCache {
  entries = new Map<string, Response>();
  put = vi.fn(async (entry: Entry, response: Response) => {
    this.entries.set(urlOf(entry), new Response(await response.text(), response));
  });
  match = vi.fn(async (entry: Entry) => this.entries.get(urlOf(entry))?.clone());
}

function startWorker() {
  const stores = new Map<string, FakeCache>();
  const store = (name: string) => {
    if (!stores.has(name)) stores.set(name, new FakeCache());
    return stores.get(name)!;
  };
  const caches = {
    open: vi.fn(async (name: string) => store(name)),
    match: async (entry: Entry) => {
      for (const cache of stores.values()) {
        const hit = await cache.match(entry);
        if (hit) return hit;
      }
      return undefined;
    },
  };
  const listeners = new Map<string, (event: unknown) => void>();
  const self = {
    registration: { scope: `${ORIGIN}/` },
    location: { origin: ORIGIN },
    addEventListener: (type: string, listener: (event: unknown) => void) => listeners.set(type, listener),
  };
  const fetchMock = vi.fn<(request: { url: string }) => Promise<Response>>();
  new Function("self", "caches", "fetch", source)(self, caches, fetchMock);

  const cache = store(CACHE_NAME);
  cache.entries.set(`${ORIGIN}/offline.html`, new Response("offline"));

  return {
    fetchMock,
    caches,
    cache,
    store,
    savePage(url = PAGE, label = "saved") {
      cache.entries.set(url, new Response(pageHtml(label)));
      cache.entries.set(SCRIPT, new Response("js"));
      cache.entries.set(STYLE, new Response("css"));
    },
    navigate(url = PAGE, init: { mode?: string; headers?: Record<string, string> } = {}) {
      const extended: Promise<unknown>[] = [];
      let answer: Promise<Response> | undefined;
      let settled = false;
      listeners.get("fetch")!({
        request: { url, method: "GET", mode: init.mode ?? "navigate", headers: new Headers(init.headers) },
        respondWith: (value: Promise<Response>) => (answer = Promise.resolve(value)),
        waitUntil: (value: Promise<unknown>) => extended.push(value),
      });
      answer!.then(
        () => (settled = true),
        () => (settled = true),
      );
      return { answer: answer!, extended, isSettled: () => settled };
    },
  };
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((onResolve, onReject) => {
    resolve = onResolve;
    reject = onReject;
  });
  return { promise, resolve, reject };
}

const stalled = () => new Promise<Response>(() => undefined);

describe("service worker page loads", () => {
  const unhandled = vi.fn();

  beforeEach(() => {
    vi.useFakeTimers();
    unhandled.mockClear();
    process.on("unhandledRejection", unhandled);
  });

  afterEach(async () => {
    vi.useRealTimers();
    // Unhandled rejections are reported after the microtask queue drains.
    await new Promise((done) => setTimeout(done, 0));
    process.off("unhandledRejection", unhandled);
    expect(unhandled).not.toHaveBeenCalled();
  });

  it("shows the saved page when the connection stalls, and not before the wait is over", async () => {
    const worker = startWorker();
    worker.savePage();
    worker.fetchMock.mockImplementation(stalled);
    const visit = worker.navigate();

    await vi.advanceTimersByTimeAsync(PATIENCE_MS - 1);
    expect(visit.isSettled()).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(await (await visit.answer).text()).toContain("saved");
  });

  it("refreshes the saved copy when a slow answer arrives after it was shown", async () => {
    const worker = startWorker();
    worker.savePage();
    const network = deferred<Response>();
    worker.fetchMock.mockReturnValue(network.promise);
    const visit = worker.navigate();

    await vi.advanceTimersByTimeAsync(PATIENCE_MS);
    expect(await (await visit.answer).text()).toContain("saved");

    network.resolve(new Response(pageHtml("fresh")));
    // The write is held open by the event, so the browser cannot stop it early.
    await Promise.all(visit.extended);
    expect(await worker.cache.entries.get(PAGE)!.clone().text()).toContain("fresh");
  });

  it("uses the network and saves the page on an ordinary visit", async () => {
    const worker = startWorker();
    worker.savePage();
    worker.fetchMock.mockResolvedValue(new Response(pageHtml("fresh")));
    const visit = worker.navigate();

    expect(await (await visit.answer).text()).toContain("fresh");
    await Promise.all(visit.extended);
    expect(await worker.cache.entries.get(PAGE)!.clone().text()).toContain("fresh");
    expect(worker.cache.match).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("falls back at once when the network fails", async () => {
    const worker = startWorker();
    worker.savePage();
    worker.fetchMock.mockRejectedValue(new TypeError("Failed to fetch"));

    expect(await (await worker.navigate().answer).text()).toContain("saved");
    expect(await (await worker.navigate(`${ORIGIN}/never-visited/`).answer).text()).toBe("offline");
  });

  it("passes an error status through without saving it", async () => {
    const worker = startWorker();
    worker.savePage();
    worker.fetchMock.mockResolvedValue(new Response("gone", { status: 404 }));
    const visit = worker.navigate();

    expect((await visit.answer).status).toBe(404);
    await Promise.all(visit.extended);
    expect(worker.cache.put).not.toHaveBeenCalled();
  });

  it("keeps waiting for a page that was never visited", async () => {
    const worker = startWorker();
    const network = deferred<Response>();
    worker.fetchMock.mockReturnValue(network.promise);
    const visit = worker.navigate();

    await vi.advanceTimersByTimeAsync(PATIENCE_MS * 5);
    expect(visit.isSettled()).toBe(false);
    network.resolve(new Response(pageHtml("slow but real")));
    expect(await (await visit.answer).text()).toContain("slow but real");
  });

  it("never saves or serves a saved page for a URL with a query string", async () => {
    const worker = startWorker();
    const shared = `${ORIGIN}/tools/emi/?principal=500000`;
    worker.savePage(shared, "someone's figures");
    const network = deferred<Response>();
    worker.fetchMock.mockReturnValue(network.promise);
    const visit = worker.navigate(shared);

    await vi.advanceTimersByTimeAsync(PATIENCE_MS * 5);
    expect(visit.isSettled()).toBe(false);
    network.resolve(new Response(pageHtml("fresh")));
    expect(await (await visit.answer).text()).toContain("fresh");
    await Promise.all(visit.extended);
    expect(worker.cache.put).not.toHaveBeenCalled();

    worker.fetchMock.mockRejectedValue(new TypeError("Failed to fetch"));
    expect(await (await worker.navigate(shared).answer).text()).toBe("offline");
  });

  it.each([
    ["script", SCRIPT],
    ["stylesheet", STYLE],
  ])("waits for the network when a %s of the saved page is missing", async (_kind, asset) => {
    const worker = startWorker();
    worker.savePage();
    worker.cache.entries.delete(asset);
    const network = deferred<Response>();
    worker.fetchMock.mockReturnValue(network.promise);
    const visit = worker.navigate();

    await vi.advanceTimersByTimeAsync(PATIENCE_MS * 5);
    expect(visit.isSettled()).toBe(false);
    network.resolve(new Response(pageHtml("fresh")));
    expect(await (await visit.answer).text()).toContain("fresh");
  });

  it("does not show a page left in the cache of an older deploy", async () => {
    const worker = startWorker();
    const old = worker.store("fintech-atlas-old");
    old.entries.set(PAGE, new Response(pageHtml("old deploy")));
    old.entries.set(SCRIPT, new Response("js"));
    old.entries.set(STYLE, new Response("css"));
    worker.fetchMock.mockImplementation(stalled);
    const visit = worker.navigate();

    await vi.advanceTimersByTimeAsync(PATIENCE_MS * 5);
    expect(visit.isSettled()).toBe(false);
  });

  it("still answers when the cache is full or unreadable", async () => {
    const worker = startWorker();
    worker.savePage();
    worker.cache.put.mockRejectedValue(new Error("QuotaExceededError"));
    worker.fetchMock.mockResolvedValueOnce(new Response(pageHtml("fresh")));
    const visit = worker.navigate();
    expect(await (await visit.answer).text()).toContain("fresh");
    await Promise.all(visit.extended);

    worker.caches.open.mockRejectedValue(new Error("cache unavailable"));
    const network = deferred<Response>();
    worker.fetchMock.mockReturnValue(network.promise);
    const slow = worker.navigate();
    await vi.advanceTimersByTimeAsync(PATIENCE_MS);
    expect(slow.isSettled()).toBe(false);
    network.resolve(new Response(pageHtml("late")));
    expect(await (await slow.answer).text()).toContain("late");
  });

  it("marks a saved page with its date, so that the page can tell the reader", async () => {
    const worker = startWorker();
    worker.savePage();
    const date = "Tue, 01 Dec 2026 10:00:00 GMT";
    worker.cache.entries.set(PAGE, new Response(pageHtml("saved"), { headers: { Date: date } }));

    worker.fetchMock.mockImplementation(stalled);
    const slow = worker.navigate();
    await vi.advanceTimersByTimeAsync(PATIENCE_MS);
    expect((await slow.answer).headers.get("Server-Timing")).toBe(`saved-copy;desc="${date}"`);

    worker.fetchMock.mockRejectedValueOnce(new TypeError("Failed to fetch"));
    const offline = await worker.navigate().answer;
    expect(offline.headers.get("Server-Timing")).toBe(`saved-copy;desc="${date}"`);

    worker.fetchMock.mockResolvedValueOnce(new Response(pageHtml("fresh")));
    expect((await worker.navigate().answer).headers.has("Server-Timing")).toBe(false);
  });
});

describe("service worker links followed inside the app", () => {
  const DATA = `${PAGE}index.txt?_rsc=abc`;

  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("gives up on stalled page data when the page is saved, then shows that page at once", async () => {
    const worker = startWorker();
    worker.savePage();
    worker.fetchMock.mockImplementation(stalled);
    const link = worker.navigate(DATA, { mode: "cors" });

    await vi.advanceTimersByTimeAsync(PATIENCE_MS - 1);
    expect(link.isSettled()).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect((await link.answer).type).toBe("error");

    // Next.js answers that failure with a full load of the same page.
    const load = worker.navigate();
    await vi.advanceTimersByTimeAsync(0);
    expect(await (await load.answer).text()).toContain("saved");

    // Only that one load skips the wait.
    const next = worker.navigate();
    await vi.advanceTimersByTimeAsync(PATIENCE_MS - 1);
    expect(next.isSettled()).toBe(false);
  });

  it("does not skip the wait for a full load that comes much later", async () => {
    const worker = startWorker();
    worker.savePage();
    worker.fetchMock.mockImplementation(stalled);
    worker.navigate(DATA, { mode: "cors" });
    await vi.advanceTimersByTimeAsync(PATIENCE_MS * 2);

    const load = worker.navigate();
    await vi.advanceTimersByTimeAsync(PATIENCE_MS - 1);
    expect(load.isSettled()).toBe(false);
  });

  it.each([
    ["the page is not saved", false, undefined],
    ["the request is only a prefetch", true, { "next-router-prefetch": "1" }],
  ])("keeps waiting when %s", async (_case, saved, headers) => {
    const worker = startWorker();
    if (saved) worker.savePage();
    const network = deferred<Response>();
    worker.fetchMock.mockReturnValue(network.promise);
    const link = worker.navigate(DATA, { mode: "cors", headers });

    await vi.advanceTimersByTimeAsync(PATIENCE_MS * 5);
    expect(link.isSettled()).toBe(false);
    network.resolve(new Response("data"));
    expect(await (await link.answer).text()).toBe("data");
  });
});
