[Español](GOVERNANCE.es.md)

# Vera governance

Vera is a free-software research project published by
[MediaFranca](https://mediafranca.net/). Governance must protect both genuine
participation and the chain of sovereignty, provenance, and responsibility the
project requires from personal memory infrastructure.

This document describes the current model. It does not pretend a mature
community already exists; it provides a public path for forming one.

## Principles

1. **The specification governs behavior.** Allium guarantees are discussed
   before implementation.
2. **Provenance is preserved.** Contributions state their origin and remain
   attributable even when agents helped produce them.
3. **Custody is not authorship.** MediaFranca publishes and protects the
   project; it does not become the author of third-party work by default.
4. **The corpus remains sovereign.** Convenience never justifies hidden
   extraction, lock-in, or an unreviewed expansion of authority.
5. **Evidence outranks confidence.** Compatibility and completion are claims
   backed by reproducible tests and explicit limits.
6. **Decisions remain reversible where possible.** Small branches, reviewable
   PRs, migrations, and rollback points preserve history.

## Roles

- **Founder and current maintainer — Herbert Spencer:** sets the research
  direction, product purpose, releases, and final project decisions.
- **Custodian — MediaFranca:** maintains public infrastructure, legal
  publication, repositories, and continuity without claiming authorship.
- **Contributors:** retain authorship of their contributions and participate
  through Issues, Discussions, specifications, documentation, tests, and PRs.
- **Users and research participants:** provide situated evidence. Their corpora
  and testimony are never treated as repository material by default.

## Decision path

Questions and early proposals begin in
[Discussions](https://github.com/mediafranca/vera/discussions). A bounded,
actionable change becomes an Issue or pull request. Behavior changes cite or
update the governing Allium specification. The maintainer decides after public
reasoning, evidence, and review; disagreement remains in history rather than
being rewritten as consensus.

Every pull request uses its own branch, targets `main`, increments SemVer, and
passes the required gates. Merging code does not by itself authorize a
production deployment, data migration, publication of a private page, or
release artifact.

## Releases and related repositories

Vera, Vera Conecta, and Vera Clip have independent versions and release cycles.
Cross-repository compatibility requires end-to-end evidence; equal version
numbers mean nothing. Releases identify the exact merged commit and publish
their limitations alongside their artifacts.

## Changing governance

Material governance changes use a pull request, explain who gains or loses
authority, and retain the previous text in Git history. The founder currently
holds final authority. A future transfer of custody must be explicit,
documented, and preserve authorship, licenses, and user sovereignty.
