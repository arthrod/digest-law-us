# Contributing to American Legal Digest (`digest-law-us`)

Thank you for contributing to **digest.law**, the public site, SKOS exporter, and Cloudflare Worker for the **American Legal Digest**.

## Ways to Contribute

- **Substantive legal corrections or missing authorities**: Use the [contact form](https://digest.law/contact/?topic=correction) or open a [Bug Report](https://github.com/arthrod/digest-law-us/issues/new/choose) citing the topic IRI (`https://w3id.org/digest-law/concept/{id}`) and primary authority.
- **Join the review committee**: Apply via [digest.law/contact/?topic=reviewer](https://digest.law/contact/?topic=reviewer).
- **Site, search, accessibility, SKOS, or MCP improvements**: Open an issue or pull request in this repository.

## Local Development & Verification

```sh
pnpm install --frozen-lockfile
pnpm test                # bun test src worker scripts
pnpm run check           # ultracite / oxlint
pnpm run format:check    # oxfmt --check .
```

To run a fast end-to-end build against the committed sample fixture corpus without needing the private research checkout:

```sh
CORPUS_DIR=fixtures/corpus PURGE_DIR=fixtures/purge ASTRO_PRERENDER_WORKERS=0 pnpm run build
bun scripts/check-head.ts dist --all
pnpm run skos:check
pnpm run typecheck
```

## Architectural Constraints

Before changing build scripts, `wrangler.jsonc`, or Worker routing, read [AGENTS.md](../AGENTS.md) and [docs/build-and-deploy.md](../docs/build-and-deploy.md):

1. Every published count on the site is derived at build time from the corpus or purge manifests — never type static corpus numbers into prose.
2. Keep `astro.config.ts`, `content.config.ts`, and `pnpm-lock.yaml` untouched unless a change specifically requires them; changing them invalidates the production incremental build cache.
3. Run `pnpm run format` (`oxfmt .`) and `pnpm run check` (`ultracite check`) before submitting a PR.
