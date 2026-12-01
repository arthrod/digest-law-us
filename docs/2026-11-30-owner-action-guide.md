# Owner Action Guide — External Submissions, Deploy, & Phase 2

2026-11-30. Everything automatable inside `digest-law-us` has been implemented, tested, and pushed to `main` (keeping `astro.config.ts`, `src/content.config.ts`, and `pnpm-lock.yaml` untouched so the production host's 24.5 GB `.astro-cache` remains warm).

The items below require your credentials, production deploy host, or a deliberate Tier-3 rebuild decision.

---

## 1. Deploy the Full Site Build (`pnpm run deploy:full`)

Because shared layout and view components (`Layout.astro`, `SiteHeader.astro`, `SiteFooter.astro`, `AreaView.astro`, `DigestView.astro`, `SourceView.astro`, `SkosRail.astro`) changed, the next production build is a **full re-render (~27 minutes)**. Do **not** use `--only=root` until after this full deploy succeeds, and **never pipe** the build output (pipes hide exit codes).

```bash
# On the production build host (with ../key-digest-runner up to date):
pnpm run deploy:full
```

After `deploy:full` finishes and `pnpm run smoke` passes:

1. Commit the updated `scripts/shard-assignments.json` (it will record the new `rss` and `recent` folders; `downloads/` stays on the root Worker automatically via `staysOnRoot()`).
2. Enable the weekly production smoke monitor by uncommenting `schedule:` in `.github/workflows/smoke-prod.yml` and pushing that 2-line change.

---

## 2. Submit to External MCP & Agent Directories (Zero Code Needed)

All discovery manifests are already committed, schema-validated, and tested in CI:

- **Official Model Context Protocol Registry** (`https://registry.modelcontextprotocol.io`):
  - Manifest: `server.json` (schema `2025-12-11`, 95-char description ≤ 100-char limit, `streamable-http` remote at `https://digest.law/mcp`).
  - Publish with the official `mcp-publisher` CLI (authenticates via GitHub OIDC for `io.github.arthrod/digest-law`):
    ```bash
    mcp-publisher login github
    mcp-publisher publish
    ```
- **Glama.ai MCP Directory** (`https://glama.ai/mcp/servers`):
  - Verification manifests are already in place at `glama.json` and `public/.well-known/glama.json` (`maintainers: ["arthrod"]`). Submit `https://github.com/arthrod/digest-law-us` and `https://digest.law/mcp` in the Glama web dashboard.
- **PulseMCP / Smithery / Cursor Directory**:
  - Submit `https://digest.law/mcp` (zero auth, Streamable HTTP) and `https://github.com/arthrod/digest-law-us` (`llms-install.md` and `plugins/digest-law/` are ready for automated crawlers).

---

## 3. Dependabot Security Alert #56 (Batch with Next Tier-3 Refresh)

GitHub flagged 1 moderate dependency vulnerability on `main`:

- https://github.com/arthrod/digest-law-us/security/dependabot/56

We intentionally left `pnpm-lock.yaml` untouched so the production host's 24.5 GB `.astro-cache` (`lockfileHash`) is not invalidated. When you are ready for a Tier-3 rebuild:

```bash
pnpm audit
pnpm update <affected-package>
pnpm test && pnpm run typecheck && pnpm run check
```

---

## 4. Optional Future Enhancements (Phase 2)

1. **Per-Area Typographic Open Graph Cards (45 images)**: Generate 45 Michigan-blue + Eliza PNG cards (1200×630) for top-level areas so links shared on LinkedIn, Bluesky, X, and Slack display area-specific social previews instead of `/default-og.jpg`.
2. **Full-Text / Semantic Digest Search over `/mcp` (`search_digests`)**: Today `/mcp` searches the ~55.7k SKOS concept catalog while Pagefind serves browser full-text search. Adding a Cloudflare Vectorize or pre-built passage index behind a new `search_digests` MCP tool would let agents search directly inside the 10-section prose and retained sources.
3. **Reverse Authority Index (`key-digest-runner`)**: Indexing which digests cite the same Supreme Court case or U.S.C. section in `key-digest-runner` would unlock _"Digests citing this authority"_ cross-links across areas.
