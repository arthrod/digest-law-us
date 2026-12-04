/**
 * Retained-source pages carry X-Robots-Tag: noindex, noarchive; nothing else
 * does. The header is set in the Worker so it reaches every shard on the next
 * deploy, without a rebuild.
 */
import { describe, expect, test } from "bun:test";

import { isSourcePage, SOURCE_ROBOTS } from "../src/lib/source-page";
import worker from "./index";
import type { MarkdownAi } from "./markdown";

type WorkerEnv = Parameters<typeof worker.fetch>[1];

const SOURCE = "/contract-law/consideration/sources/drennan-v-star-paving/",
  get = (path: string, headers: Record<string, string> = {}) =>
    new Request(`https://digest.law${path}`, { headers }),
  page = (status = 200) =>
    new Response(status === 304 ? null : "<html>retained text</html>", {
      headers: { "content-type": "text/html; charset=utf-8", etag: '"abc"' },
      status,
    }),
  // oxlint-disable-next-line eslint/sort-vars -- envAnswering closes over page (TDZ)
  envAnswering = (status = 200) =>
    ({
      ASSETS: { fetch: () => Promise.resolve(page(status)) },
    }) as unknown as WorkerEnv;

describe("isSourcePage", () => {
  test.each([
    SOURCE,
    "/contract-law/consideration/sources/drennan-v-star-paving",
    "/contract-law/consideration/sources/drennan-v-star-paving/2/",
    "/contract-law/consideration/sources/drennan-v-star-paving/14",
  ])("%s is a source page", (path) => {
    expect(isSourcePage(path)).toBe(true);
  });

  test.each([
    "/",
    "/contract-law/consideration/",
    "/contract-law/consideration/sources/",
    "/contract-law/consideration/sources/a/b/",
    "/methodology/",
  ])("%s is not", (path) => {
    expect(isSourcePage(path)).toBe(false);
  });
});

describe("X-Robots-Tag", () => {
  test("a source page is noindex, noarchive", async () => {
    const response = await worker.fetch(get(SOURCE), envAnswering());
    expect(response.headers.get("x-robots-tag")).toBe(SOURCE_ROBOTS);
  });

  test("a continuation chunk is too", async () => {
    const response = await worker.fetch(get(`${SOURCE}3/`), envAnswering());
    expect(response.headers.get("x-robots-tag")).toBe(SOURCE_ROBOTS);
  });

  test("a digest page is left indexable", async () => {
    const response = await worker.fetch(
      get("/contract-law/consideration/"),
      envAnswering()
    );
    expect(response.headers.has("x-robots-tag")).toBe(false);
  });

  test("the body, status, and ETag pass through untouched", async () => {
    const response = await worker.fetch(get(SOURCE), envAnswering());
    expect(response.status).toBe(200);
    expect(response.headers.get("etag")).toBe('"abc"');
    expect(await response.text()).toBe("<html>retained text</html>");
  });

  test("a 304 revalidation keeps the header", async () => {
    const response = await worker.fetch(
      get(SOURCE, { "if-none-match": '"abc"' }),
      envAnswering(304)
    );
    expect(response.status).toBe(304);
    expect(response.headers.get("x-robots-tag")).toBe(SOURCE_ROBOTS);
  });

  test("the converted Markdown rendition of a source page is noindex too", async () => {
    const ai: MarkdownAi = {
        toMarkdown: () =>
          Promise.resolve({
            data: "# Retained source\n",
            format: "markdown",
            name: "index.html",
          }),
      },
      response = await worker.fetch(get(SOURCE, { accept: "text/markdown" }), {
        ...envAnswering(),
        AI: ai,
      } as unknown as WorkerEnv);
    expect(response.headers.get("content-type")).toContain("text/markdown");
    expect(await response.text()).toBe("# Retained source\n");
    expect(response.headers.get("x-robots-tag")).toBe(SOURCE_ROBOTS);
  });

  test("the HTML fallback for a Markdown request is noindex too", async () => {
    const response = await worker.fetch(
      get(SOURCE, { accept: "text/markdown" }),
      envAnswering()
    );
    expect(response.headers.get("content-type")).toContain("text/html");
    expect(response.headers.get("x-robots-tag")).toBe(SOURCE_ROBOTS);
  });
});
