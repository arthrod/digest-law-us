## Summary

<!-- Clear, concise description of what this pull request changes and why. -->

## Build Tier Impact

<!-- Check the highest tier touched (see docs/2026-11-07-seo-agent-readiness.md): -->

- [ ] **Tier 0** — `worker/`, `public/` root assets, skills/plugins, scripts, docs, tests (root-only deploy)
- [ ] **Tier 1** — Single Astro route (`/search/`, `/agents/`, `/rss.xml`, `/robots.txt`)
- [ ] **Tier 2** — Shared layout/components/views (re-renders pages on next full build)
- [ ] **Tier 3** — `astro.config.ts`, `content.config.ts`, or `pnpm-lock.yaml` (forces cold content sync)

## Verification

- [ ] `pnpm test` passes
- [ ] `pnpm run check` & `pnpm run format:check` pass
- [ ] Read [.github/CONTRIBUTING.md](https://github.com/arthrod/digest-law-us/blob/main/.github/CONTRIBUTING.md)

## Related Issue

Closes: #<!-- Issue number, if applicable -->
