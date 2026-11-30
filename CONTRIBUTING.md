[Español](CONTRIBUTING.es.md)

# Contributing to Vera

Vera is infrastructure between a person, their intellectual memory, and the
agents allowed to work with it. A contribution must state which human capacity
it protects or expands, which guarantee it preserves, and how that claim was
tested.

## Two participation paths

1. **Use the published application.** Constitute a real library, join
   [Discussions](https://github.com/mediafranca/vera/discussions), and report
   reproducible defects through Issues.
2. **Work from source.** Fork or clone the repository, create a short-lived
   branch, run Vera locally, and open a pull request to `main`.

## The method

1. Specification before behavior: find or write the governing Allium spec.
2. One branch and one concern per pull request; never work directly on `main`.
3. Update from `main` before proposing; never conceal divergence with a forced
   push over shared work.
4. Every integrated advancement increments SemVer and updates `CHANGELOG.md`.
5. Run the complete gate before proposing:

```sh
npm ci
npm run preflight
make check
```

The PR names the governing spec, manual evidence, SemVer increment, and
deliberately excluded scope. If behavior changes without a spec, the spec comes
first. If a package boundary or public route changes, test the full journey,
not only one endpoint.

## Documentation and i18n

Repository entry documentation is English-first for global visibility. The
living Spanish documentation at [vera.mediafranca.net](https://vera.mediafranca.net)
is the original and most current product source. Human-facing surfaces maintain
i18n; protocol identifiers, tool names, and stable error codes are not
translated.

## Related repositories

Changes to remote MCP access coordinate with
[`mediafranca/vera-conecta`](https://github.com/mediafranca/vera-conecta).
Browser-capture changes also coordinate with
[`mediafranca/vera-clip`](https://github.com/mediafranca/vera-clip). Their
versions are independent; compatibility requires end-to-end evidence.

Never commit credentials, personal corpora, raw captures, production backups,
or logs that contain payloads. Security reports use the private channel in
[SECURITY.md](SECURITY.md).
