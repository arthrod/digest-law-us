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
import { promises as fs } from "node:fs";
import type { Stats } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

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
  config: { cacheDir?: string | URL; root: URL };
  collection: string;
  logger: {
    info: (m: string) => void;
    warn: (m: string) => void;
    error: (m: string) => void;
  };
  watcher?: {
    add: (p: string) => void;
    on: (e: string, f: (p: string) => void) => void;
  };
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

/**
 * (mtimeMs, size) each entry was last ingested under, keyed by path relative
 * to the base dir. `undefined` marks a dropped marker; JSON.stringify skips
 * those, which is how stale entries leave the file without `delete`.
 */
type Marker = Record<string, [number, number] | undefined>;

/**
 * Resolves a glob entry path, relative to `base`, to a file URL.
 * (Same escaping as astro's glob loader; a leading "name:" in entry cannot
 * parse as a URL scheme because we concatenate onto the absolute base.)
 */
function resolveEntryUrl(entry: string, base: URL): URL {
  return new URL(
    `${base.href}${encodeURI(entry).replaceAll(/[#?]/gu, encodeURIComponent)}`
  );
}

function sidecarPath(ctx: MtimeLoaderCtx, collection: string): string {
  // The resolved config hands us cacheDir as a URL object (not the string
  // astro.config.ts was written with) — handle both.
  const raw = ctx.config.cacheDir ?? "./.astro-cache",
    // oxlint-disable-next-line eslint/sort-vars -- dir derives from raw (TDZ)
    dir =
      raw instanceof URL
        ? fileURLToPath(raw)
        : raw.startsWith("file://")
          ? fileURLToPath(new URL(raw))
          : fileURLToPath(new URL(raw, ctx.config.root));
  return path.posix.join(dir, `mtime-index-${collection}.json`);
}

async function readMarkers(file: string): Promise<Marker> {
  try {
    return JSON.parse(await fs.readFile(file, "utf8")) as Marker;
  } catch {
    return {};
  }
}

async function pathExists(target: string): Promise<boolean> {
  try {
    await fs.stat(target);
    return true;
  } catch {
    return false;
  }
}

/** `fs.stat` that swallows ENOENT and friends; guards handle the undefined. */
async function statQuiet(target: string): Promise<Stats | undefined> {
  try {
    return await fs.stat(target);
  } catch {
    return undefined;
  }
}

/**
 * Drop-in replacement for `glob()` from astro/loaders with a stat fast path.
 * See the module doc for the design.
 */
export function mtimeGlob(options: MtimeGlobOptions): Loader {
  const userGenerateId =
      options.generateId ?? ((opts: { entry: string }) => opts.entry),
    // oxlint-disable-next-line eslint/sort-vars -- generateId wraps userGenerateId (TDZ)
    generateId = (opts: {
      base: string;
      data: Record<string, unknown>;
      entry: string;
    }) => String(userGenerateId(opts)),
    // oxlint-disable-next-line eslint/sort-vars -- closure state, no dependency order exists
    fileToIdMap = new Map<string, string>();

  return {
    name: "mtime-glob-loader",
    load: async (rawCtx: Parameters<Loader["load"]>[0]) => {
      const ctx = rawCtx as unknown as MtimeLoaderCtx,
        { config, collection, logger, watcher, parseData, store, generateDigest, entryTypes } = ctx,
        renderFunctionByContentType = new WeakMap(),
        untouchedEntries = new Set(store.keys()),
        // oxlint-disable-next-line eslint/sort-vars -- env read; declaration order
        force = process.env.CORPUS_SYNC_FORCE === "1",
        // oxlint-disable-next-line eslint/sort-vars -- baseDir is the URL everything below resolves against
        baseDir = new URL(options.base, config.root);
      if (!baseDir.pathname.endsWith("/")) {
        baseDir.pathname = `${baseDir.pathname}/`;
      }
      // oxlint-disable-next-line eslint/one-var -- must follow the baseDir trailing-slash fix above
      const basePath = fileURLToPath(baseDir),
        // oxlint-disable-next-line eslint/sort-vars -- baseExists stats basePath (TDZ)
        baseExists = await pathExists(basePath);
      if (!baseExists) {
        logger.warn(`The base directory "${basePath}" does not exist.`);
      }

      // oxlint-disable-next-line eslint/one-var -- must follow the missing-base warning above
      const markersPath = sidecarPath(ctx, collection),
        // oxlint-disable-next-line eslint/sort-vars -- markers is read via markersPath (TDZ)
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
          // oxlint-disable-next-line eslint/sort-vars -- contents is read from fileUrl (TDZ)
          contents = await fs
            .readFile(fileUrl, "utf8")
            .catch((error: Error) => {
              logger.error(`Error reading ${entry}: ${error.message}`);
            });
        if (contents === undefined) {
          logger.warn(`No contents found for ${entry}`);
          return;
        }
        // oxlint-disable-next-line eslint/one-var, eslint/sort-vars -- must follow the no-contents guard above; id derives from data (TDZ)
        const { body, data } = await entryType.getEntryInfo({ contents, fileUrl }),
          id = generateId({ base: baseDir.href, data, entry });
        if (oldId && oldId !== id) {
          store.delete(oldId);
        }
        untouchedEntries.delete(id);
        // oxlint-disable-next-line eslint/one-var -- must follow the old-id rename bookkeeping above
        const digest = generateDigest(contents),
          existingEntry = store.get(id),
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
        // oxlint-disable-next-line eslint/one-var -- must follow the digest-match early return above
        const parsedData = await parseData({ data, filePath, id }),
          relativePath = path.posix.relative(fileURLToPath(config.root), filePath);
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
        ingested += 1;
      }

      // oxlint-disable-next-line eslint/one-var -- must follow the base-exists warning above
      const files = (await tinyglobby(options.pattern, {
        cwd: basePath,
        expandDirectories: false,
      })) as string[];
      if (baseExists && files.length === 0) {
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

      // oxlint-disable-next-line eslint/one-var -- must follow the empty-glob warning above
      const limit = pLimit(16);
      await Promise.all(
        files.map((entry) =>
          limit(async () => {
            const entryType = configForFile(entry),
              filePath = fileURLToPath(resolveEntryUrl(entry, baseDir)),
              stats = await statQuiet(filePath);
            if (!stats) {
              logger.warn(`Stat failed for ${entry}`);
              return;
            }
            // oxlint-disable-next-line eslint/one-var, eslint/sort-vars -- must follow the stat-failure guard above; existing is looked up by probeId (TDZ)
            const marker = markers[entry],
              probeId = generateId({ base: baseDir.href, data: {}, entry }),
              // oxlint-disable-next-line eslint/sort-vars -- existing is looked up by probeId (TDZ)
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
              skipped += 1;
              return;
            }
            await ingest(entry, entryType, stats);
          })
        )
      );

      for (const id of untouchedEntries) {
        store.delete(id);
      }
      // Prune markers for files that no longer match: undefined values vanish
      // in JSON.stringify, which avoids dynamic `delete` on the shared object.
      // oxlint-disable-next-line eslint/one-var -- must follow the untouched cleanup above
      const matched = new Set(files);
      for (const key of Object.keys(markers)) {
        if (!matched.has(key)) {
          markers[key] = undefined;
        }
      }
      await fs.mkdir(path.posix.dirname(markersPath), { recursive: true });
      await fs.writeFile(markersPath, JSON.stringify(markers), "utf8");
      logger.info(
        `mtime-glob [${collection}]: ${files.length} matched, ${skipped} skipped via mtime fast path, ${ingested} ingested`
      );

      if (!watcher) {
        return;
      }
      watcher.add(basePath);
      // oxlint-disable-next-line eslint/one-var -- must follow the watcher guard above
      const onChange = async (changedPath: string) => {
        const entry = path.posix.relative(basePath, changedPath),
          entryType = configForFile(changedPath),
          stats = await statQuiet(changedPath);
        if (!stats) {
          return;
        }
        markers[entry] = undefined;
        // oxlint-disable-next-line eslint/one-var -- must follow the stats guard above
        const oldId = fileToIdMap.get(changedPath);
        try {
          await ingest(entry, entryType, stats, oldId);
          logger.info(`Reloaded data from ${entry}`);
        } catch (error) {
          logger.error(`Failed to reload ${entry}: ${(error as Error).message}`);
        }
      };
      watcher.on("change", onChange);
      watcher.on("add", onChange);
      watcher.on("unlink", (deletedPath: string) => {
        const id = fileToIdMap.get(deletedPath);
        if (id) {
          store.delete(id);
          fileToIdMap.delete(deletedPath);
        }
        markers[path.posix.relative(basePath, deletedPath)] = undefined;
      });
    },
  };
}
