/**
 * mtime-glob: Astro content loader that behaves exactly like `glob()` from
 * astro/loaders, but with a stat-based fast path.
 *
 * Why: `glob()` re-reads, frontmatter-parses, id-generates and content-hashes
 * every matched file on every sync, warm or cold (glob.js computes the digest
 * only after `getEntryInfo`). At this corpus's scale (679k markdown files)
 * that is ~14 h of single-threaded work per build — the whole reason deploys
 * take days. The content layer's data store is already incremental: an entry
 * whose content digest matches is not re-parsed or re-rendered. The only
 * missing piece is knowing *which* files to even read.
 *
 * How: on load, `tinyglobby` + `fs.stat` produce (mtime, size) for every
 * match. A sidecar index (one JSON file per collection, in the Astro
 * cacheDir) remembers the (mtime, size) each entry was last ingested under.
 * Match + entry present in the data store → skip the read entirely. Miss →
 * ingest through the same path `glob()` uses (`getEntryInfo`, `parseData`,
 * render, digest, `store.set`) and refresh the marker.
 *
 * Correctness: the fast path is only taken when the id probe
 * (`generateId({ entry, base, data: {} })`) resolves to an existing store
 * entry with a digest — a `generateId` that depends on frontmatter data
 * (e.g. `data.slug`) probes to a different id, misses, and falls through to
 * the full path. Ids in this repo are path-derived (`rawId`), so the probe is
 * exact.
 *
 * Known trade-off: content that changes while keeping identical mtime and
 * size would be skipped (same-second rewrite). Corpus writes are fresh files
 * and git checkouts stamp fresh mtimes, and `ids:check` / the nightly corpus
 * gate / `smoke` remain content-level backstops. Set `CORPUS_SYNC_FORCE=1`
 * to re-ingest everything.
 */
import { existsSync, promises as fs, mkdirSync } from "node:fs";
import { posix } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import type { Loader } from "astro/loaders";
import pLimit from "p-limit";
import { glob as tinyglobby } from "tinyglobby";

/**
 * The fields `glob()`'s compiled loader actually receives. The public
 * `LoaderContext` type omits `entryTypes` and the store's `addAssetImports`
 * (both exist at runtime — see astro's dist/content/loaders/glob.js), so we
 * work through this structural superset.
 */
interface MtimeLoaderCtx {
  config: { cacheDir?: string; root: URL; prerenderConflictBehavior?: string };
  collection: string;
  logger: {
    info: (m: string) => void;
    warn: (m: string) => void;
    error: (m: string) => void;
  };
  watcher?:
    | {
        add: (p: string) => void;
        on: (e: string, f: (p: string) => void) => void;
      }
    | undefined;
  parseData: (a: {
    id: string;
    data: Record<string, unknown>;
    filePath: string;
  }) => Promise<Record<string, unknown>>;
  store: {
    keys: () => Set<string> | string[];
    get: (id: string) => Record<string, unknown> | undefined;
    set: (entry: Record<string, unknown>) => void;
    delete: (id: string) => unknown;
    addModuleImport?: (filePath: string) => void;
    addAssetImports?: (imports: unknown, filePath: string) => void;
  };
  generateDigest: (contents: string) => string;
  entryTypes: Map<string, unknown>;
}

interface EntryType {
  getEntryInfo: (a: {
    contents: string;
    fileUrl: URL;
  }) => Promise<{ body?: string; data: Record<string, unknown> }>;
  getRenderFunction?: (config: unknown) => Promise<unknown>;
}

export interface MtimeGlobOptions {
  /** Absolute-or-root-relative directory the pattern matches under (like glob()'s `base`). */
  base: string;
  pattern: string | string[];
  /** Like glob()'s `generateId`. The fast path requires an id derived from `entry` alone. */
  generateId?: (opts: {
    entry: string;
    base: string;
    data: Record<string, unknown>;
  }) => string;
  /** Like glob()'s `retainBody`. */
  retainBody?: boolean;
  /** Like glob()'s `deferRender`. */
  deferRender?: boolean;
}

type Marker = Record<string, [mtimeMs: number, size: number]>;

/**
 * Resolves a glob entry path, relative to `base`, to a file URL.
 * (Same escaping as astro's glob loader: `./` prefix keeps a leading `name:`
 * from parsing as a scheme; `#`/`?` are percent-encoded.)
 */
function resolveEntryUrl(entry: string, base: URL): URL {
  return new URL(
    `./${encodeURI(entry).replaceAll(/[#?]/g, encodeURIComponent)}`,
    base
  );
}

function sidecarPath(ctx: MtimeLoaderCtx, collection: string): string {
  const raw = ctx.config.cacheDir ?? "./.astro-cache",
    dir = raw.startsWith("file://")
      ? fileURLToPath(new URL(raw))
      : fileURLToPath(new URL(raw, ctx.config.root));
  return posix.join(dir, `mtime-index-${collection}.json`);
}

async function readMarkers(path: string): Promise<Marker> {
  try {
    return JSON.parse(await fs.readFile(path, "utf8")) as Marker;
  } catch {
    return {};
  }
}

/**
 * Drop-in replacement for `glob()` from astro/loaders with a stat fast path.
 * See the module doc for the design.
 */
export function mtimeGlob(options: MtimeGlobOptions): Loader {
  const userGenerateId = options.generateId ?? ((opts) => opts.entry),
    generateId = (opts: {
      entry: string;
      base: string;
      data: Record<string, unknown>;
    }) => String(userGenerateId(opts)),
    fileToIdMap = new Map<string, string>();

  return {
    load: async (rawCtx: Parameters<Loader["load"]>[0]) => {
      const ctx = rawCtx as unknown as MtimeLoaderCtx,
        {
          config,
          collection,
          logger,
          watcher,
          parseData,
          store,
          generateDigest,
          entryTypes,
        } = ctx,
        renderFunctionByContentType = new WeakMap(),
        untouchedEntries = new Set(store.keys()),
        force = process.env.CORPUS_SYNC_FORCE === "1",
        baseDir = new URL(options.base, config.root);
      if (!baseDir.pathname.endsWith("/")) {
        baseDir.pathname = `${baseDir.pathname}/`;
      }
      const basePath = fileURLToPath(baseDir);
      if (!existsSync(baseDir)) {
        logger.warn(`The base directory "${basePath}" does not exist.`);
      }

      const markersPath = sidecarPath(ctx, collection),
        markers = await readMarkers(markersPath);
      let ingested = 0,
        skipped = 0;

      async function ingest(
        entry: string,
        entryType: EntryType | undefined,
        stats: { mtimeMs: number; size: number },
        oldId?: string
      ): Promise<void> {
        if (!entryType) {
          logger.warn(`No entry type found for ${entry}`);
          return;
        }
        const fileUrl = resolveEntryUrl(entry, baseDir),
          contents = await fs
            .readFile(fileUrl, "utf8")
            .catch((error: Error) => {
              logger.error(`Error reading ${entry}: ${error.message}`);
              return;
            });
        if (contents === undefined) {
          logger.warn(`No contents found for ${entry}`);
          return;
        }
        const { body, data } = await entryType.getEntryInfo({
            contents,
            fileUrl,
          }),
          id = generateId({ base: baseDir.href, data, entry });
        if (oldId && oldId !== id) {
          store.delete(oldId);
        }
        untouchedEntries.delete(id);
        const existingEntry = store.get(id),
          digest = generateDigest(contents),
          filePath = fileURLToPath(fileUrl);
        if (
          existingEntry &&
          existingEntry.digest === digest &&
          existingEntry.filePath
        ) {
          if (existingEntry.deferredRender) {
            store.addModuleImport?.(existingEntry.filePath as string);
          }
          if (existingEntry.assetImports) {
            store.addAssetImports?.(
              existingEntry.assetImports,
              existingEntry.filePath as string
            );
          }
          fileToIdMap.set(filePath, id);
          return;
        }
        const relativePath = posix.relative(
            fileURLToPath(config.root),
            filePath
          ),
          parsedData = await parseData({ data, filePath, id });
        let rendered: unknown;
        if (entryType.getRenderFunction && !options.deferRender) {
          let render = renderFunctionByContentType.get(entryType);
          if (!render) {
            render = await entryType.getRenderFunction(config);
            renderFunctionByContentType.set(entryType, render);
          }
          rendered = await (
            render as
              | ((a: {
                  id: string;
                  data: Record<string, unknown>;
                  body?: string;
                  filePath: string;
                  digest: string;
                }) => Promise<unknown>)
              | undefined
          )?.({
            body,
            data,
            digest,
            filePath,
            id,
          });
        }
        store.set({
          assetImports: (
            rendered as { metadata?: { imagePaths?: unknown[] } } | undefined
          )?.metadata?.imagePaths,
          body: options.retainBody === false ? undefined : body,
          data: parsedData,
          deferredRender:
            entryType.getRenderFunction && options.deferRender
              ? true
              : undefined,
          digest,
          filePath: relativePath,
          id,
          rendered,
        } as Parameters<typeof store.set>[0]);
        fileToIdMap.set(filePath, id);
        markers[entry] = [stats.mtimeMs, stats.size];
        ingested++;
      }

      const files = (await tinyglobby(options.pattern, {
        cwd: basePath,
        expandDirectories: false,
      })) as string[];
      if (existsSync(baseDir) && files.length === 0) {
        logger.warn(
          `No files found matching "${options.pattern}" in directory "${basePath}"`
        );
      }

      function configForFile(file: string): EntryType | undefined {
        const ext = file.split(".").at(-1);
        if (!ext) {
          logger.warn(`No extension found for ${file}`);
          return undefined;
        }
        return entryTypes.get(`.${ext}`) as EntryType | undefined;
      }

      const limit = pLimit(16);
      await Promise.all(
        files.map((entry) =>
          limit(async () => {
            const entryType = configForFile(entry),
              filePath = fileURLToPath(resolveEntryUrl(entry, baseDir)),
              stats = await fs.stat(filePath).catch(() => {});
            if (!stats) {
              logger.warn(`Stat failed for ${entry}`);
              return;
            }
            const marker = markers[entry],
              probeId = generateId({ base: baseDir.href, data: {}, entry }),
              existing = force ? undefined : store.get(probeId);
            if (
              !force &&
              marker &&
              marker[0] === stats.mtimeMs &&
              marker[1] === stats.size &&
              existing &&
              existing.digest &&
              existing.filePath
            ) {
              untouchedEntries.delete(probeId);
              if (existing.deferredRender) {
                store.addModuleImport?.(existing.filePath as string);
              }
              if (existing.assetImports) {
                store.addAssetImports?.(
                  existing.assetImports,
                  existing.filePath as string
                );
              }
              fileToIdMap.set(filePath, probeId);
              markers[entry] = [stats.mtimeMs, stats.size];
              skipped++;
              return;
            }
            await ingest(entry, entryType, stats);
          })
        )
      );

      untouchedEntries.forEach((id) => store.delete(id));
      // Prune markers for files that no longer match (or vanished).
      const matched = new Set(files);
      for (const key of Object.keys(markers)) {
        if (!matched.has(key)) {
          delete markers[key];
        }
      }
      mkdirSync(posix.dirname(markersPath), { recursive: true });
      await fs.writeFile(markersPath, JSON.stringify(markers), "utf8");
      logger.info(
        `mtime-glob [${collection}]: ${files.length} matched, ${skipped} skipped via mtime fast path, ${ingested} ingested`
      );

      if (!watcher) {
        return;
      }
      watcher.add(basePath);
      const onChange = async (changedPath: string) => {
        const entry = posix.relative(basePath, changedPath),
          entryType = configForFile(changedPath),
          stats = await fs.stat(changedPath).catch(() => {});
        if (!stats) {
          return;
        }
        delete markers[entry];
        const oldId = fileToIdMap.get(changedPath);
        try {
          await ingest(entry, entryType, stats, oldId);
          logger.info(`Reloaded data from ${entry}`);
        } catch (error) {
          logger.error(
            `Failed to reload ${entry}: ${(error as Error).message}`
          );
        }
      };
      watcher.on("change", onChange);
      watcher.on("add", onChange);
      watcher.on("unlink", async (deletedPath: string) => {
        const id = fileToIdMap.get(deletedPath);
        if (id) {
          store.delete(id);
          fileToIdMap.delete(deletedPath);
        }
        delete markers[posix.relative(basePath, deletedPath)];
      });
    },
    name: "mtime-glob-loader",
  };
}
