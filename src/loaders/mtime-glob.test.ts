import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { promises as fs, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { posix } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import { mtimeGlob } from "./mtime-glob";

/** Minimal frontmatter splitter: `---\nkey: value\n---\nbody`. */
function getEntryInfo({ contents }: { contents: string; fileUrl: URL }) {
  const m = /^---\n([\s\S]*?)\n---\n?([\s\S]*)$/.exec(contents);
  if (!m) {
    return { body: contents, data: {} as Record<string, unknown> };
  }
  const data: Record<string, unknown> = {};
  for (const line of m[1].split("\n")) {
    const idx = line.indexOf(":");
    if (idx > 0) {
      data[line.slice(0, idx).trim()] = line.slice(idx + 1).trim();
    }
  }
  return { body: m[2], data };
}

interface FakeEntry {
  id: string;
  data: Record<string, unknown>;
  body?: string;
  filePath: string;
  digest?: string;
  [key: string]: unknown;
}

function fakeStore() {
  const map = new Map<string, FakeEntry>();
  return {
    addAssetImports: () => {},
    addModuleImport: () => {},
    delete: (k: string) => map.delete(k),
    get: (k: string) => map.get(k),
    keys: () => [...map.keys()],
    map,
    set: (v: FakeEntry) => map.set(v.id, v),
  };
}

function makeCtx(root: URL, cacheDir: string | URL) {
  const store = fakeStore();
  return {
    ctx: {
      collection: "digests",
      config: { cacheDir, root },
      entryTypes: new Map([[".md", { getEntryInfo }]]),
      generateDigest: (contents: string) =>
        createHash("sha256").update(contents).digest("hex"),
      logger: { error: () => {}, info: () => {}, warn: () => {} },
      parseData: async ({ data }: { data: Record<string, unknown> }) => data,
      store,
      watcher: undefined,
    } as unknown as Parameters<ReturnType<typeof mtimeGlob>["load"]>[0],
    store,
  };
}

let tmp: string;

beforeEach(() => {
  tmp = mkdtempSync(posix.join(tmpdir(), "mtime-glob-test-"));
});
afterEach(() => {
  rmSync(tmp, { force: true, recursive: true });
  delete process.env.CORPUS_SYNC_FORCE;
});

async function write(relative: string, content: string, mtimeMs?: number) {
  const p = posix.join(tmp, "corpus", relative);
  await fs.mkdir(posix.dirname(p), { recursive: true });
  await fs.writeFile(p, content, "utf8");
  if (mtimeMs) {
    await fs.utimes(p, new Date(mtimeMs / 1000), new Date(mtimeMs / 1000));
  }
}

const rawId = ({ entry }: { entry: string }) => entry.replace(/\.md$/u, "");

describe("mtime-glob loader", () => {
  test("first run ingests everything and writes markers", async () => {
    await write("A/A.md", "---\ntitle: a\n---\nbody a");
    await write("B/B.md", "---\ntitle: b\n---\nbody b");
    const root = pathToFileURL(`${tmp}/`),
      { ctx, store } = makeCtx(root, posix.join(tmp, "cache"));
    await mtimeGlob({
      base: "corpus",
      generateId: rawId,
      pattern: "**/*.md",
    }).load(ctx);
    expect(store.map.size).toBe(2);
    expect(store.get("A/A")).toBeDefined();
    expect(store.get("B/B")).toBeDefined();
    expect(
      await fs.exists(posix.join(tmp, "cache", "mtime-index-digests.json"))
    ).toBe(true);
  });

  test("unchanged second run skips re-ingestion entirely", async () => {
    await write("A/A.md", "---\ntitle: a\n---\nbody a");
    const root = pathToFileURL(`${tmp}/`),
      { ctx, store } = makeCtx(root, posix.join(tmp, "cache")),
      loader = mtimeGlob({
        base: "corpus",
        generateId: rawId,
        pattern: "**/*.md",
      });
    await loader.load(ctx);
    // Sentinel: if the entry were re-ingested, the digest would be recomputed.
    store.map.set("A/A", { ...store.map.get("A/A")!, digest: "SENTINEL" });
    await loader.load(ctx);
    expect(store.get("A/A")?.digest).toBe("SENTINEL");
  });

  test("changed file (mtime+size) is re-ingested", async () => {
    await write("A/A.md", "---\ntitle: a\n---\nbody a", 1_000_000_000);
    const root = pathToFileURL(`${tmp}/`),
      { ctx, store } = makeCtx(root, posix.join(tmp, "cache")),
      loader = mtimeGlob({
        base: "corpus",
        generateId: rawId,
        pattern: "**/*.md",
      });
    await loader.load(ctx);
    const before = store.get("A/A")?.digest;
    await write(
      "A/A.md",
      "---\ntitle: a2\n---\nlonger body now",
      2_000_000_000
    );
    await loader.load(ctx);
    expect(store.get("A/A")?.digest).not.toBe(before);
  });

  test("deleted file is dropped from the store", async () => {
    await write("A/A.md", "---\ntitle: a\n---\nbody a");
    await write("B/B.md", "---\ntitle: b\n---\nbody b");
    const root = pathToFileURL(`${tmp}/`),
      { ctx, store } = makeCtx(root, posix.join(tmp, "cache")),
      loader = mtimeGlob({
        base: "corpus",
        generateId: rawId,
        pattern: "**/*.md",
      });
    await loader.load(ctx);
    expect(store.map.size).toBe(2);
    await fs.rm(posix.join(tmp, "corpus", "A", "A.md"));
    await loader.load(ctx);
    expect(store.get("A/A")).toBeUndefined();
    expect(store.get("B/B")).toBeDefined();
  });

  test("CORPUS_SYNC_FORCE=1 re-ingests even when markers match", async () => {
    await write("A/A.md", "---\ntitle: a\n---\nbody a");
    const root = pathToFileURL(`${tmp}/`),
      { ctx, store } = makeCtx(root, posix.join(tmp, "cache")),
      loader = mtimeGlob({
        base: "corpus",
        generateId: rawId,
        pattern: "**/*.md",
      });
    await loader.load(ctx);
    store.map.set("A/A", { ...store.map.get("A/A")!, digest: "SENTINEL" });
    process.env.CORPUS_SYNC_FORCE = "1";
    await loader.load(ctx);
    expect(store.get("A/A")?.digest).not.toBe("SENTINEL");
  });

  test("cacheDir as a resolved-URL object is handled", async () => {
    await write("A/A.md", "---\ntitle: a\n---\nbody a");
    const root = pathToFileURL(`${tmp}/`),
      { ctx, store } = makeCtx(root, pathToFileURL(`${tmp}/cache/`));
    await mtimeGlob({
      base: "corpus",
      generateId: rawId,
      pattern: "**/*.md",
    }).load(ctx);
    expect(store.map.size).toBe(1);
    expect(
      await fs.exists(posix.join(tmp, "cache", "mtime-index-digests.json"))
    ).toBe(true);
  });

  test("data-dependent generateId falls back to the full path", async () => {
    await write("A/A.md", "---\nslug: a-slug\n---\nbody a", 1_000_000_000);
    const root = pathToFileURL(`${tmp}/`),
      { ctx, store } = makeCtx(root, posix.join(tmp, "cache")),
      loader = mtimeGlob({
        base: "corpus",
        generateId: ({ data }) => String(data.slug ?? "MISS"),
        pattern: "**/*.md",
      });
    await loader.load(ctx);
    expect(store.get("a-slug")).toBeDefined();
    // Unchanged second run: probe with empty data yields "MISS", not the
    // stored id, so the loader must fall through to full ingest, not skip.
    store.map.set("a-slug", {
      ...store.map.get("a-slug")!,
      digest: "SENTINEL",
    });
    await loader.load(ctx);
    expect(store.get("a-slug")?.digest).not.toBe("SENTINEL");
  });
});

// fileURLToPath is imported for parity with the loader's URL handling; keep
// the import referenced so linters don't strip it.
void fileURLToPath;
