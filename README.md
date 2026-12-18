<p align="center">
  <img src="docs/assets/vera-mark.svg" width="100" alt="VERA mark">
</p>

# VERA

*English · [Español](README.es.md)*

> An infrastructure for keeping and traversing one's own intellectual memory,
> and for working with artificial intelligences without handing them its governance.

![VERA showing a page and its relationship graph](https://vera.mediafranca.net/assets/vera-interface.png)

VERA does not set out to build another artificial intelligence or to replace
existing platforms. It researches and builds a layer that is missing today
between a person and those platforms: a longitudinal, sovereign and traceable
intellectual memory, governed by its author, on which different intelligences
can work without taking ownership of it.

The academic question that organizes the project is this: **how can a person
preserve their agency, memory, authorship and critical capacity when multiple
artificial intelligences take part, over years, in their education and
research?** VERA is at once the experimental instrument for investigating that
question and the technological artifact being tested. It does not assume the
answer is already settled, nor that software alone produces better learning.

## A chain of sovereignty

VERA is more than a standalone application. It is a chain of decisions and
guarantees:

1. the person keeps their corpus in readable, portable formats;
2. every intervention retains identity, provenance, authorship and history;
3. the person decides what each agent may read, write or publish;
4. changing device, institution, interface or AI provider does not require
   abandoning the accumulated memory;
5. sovereign graphs can collaborate through shared standards without merging
   into a central database.

What matters is not only the final text. It is also the **intellectual path**:
the sources, questions, relationships, revisions, disagreements and human or
machine contributions that made an idea possible. In a university setting,
that path can be studied, reflected on and assessed without reducing
authorship to the false question of whether a sentence was written entirely by
a person or by a machine.

Technically, VERA is a *local-first* personal wiki, maintainable by people and
agents. The project is documented from its own corpus so as not to maintain
parallel versions of the same explanation.

## Born from within

VERA began in an individual situation: its own corpus was used to think about,
discuss and document the system while it was being built. In that first stage,
a separately installed **Librarian** —an OpenClaw instance— worked as an agent
on the memory through the same doors VERA offers to other agents. Later
development has also used other tools, including Codex, directly on the
repository.

Today every installation constitutes a **resident Librarian** with the library,
and VERA Desktop includes its replaceable runtime. Its identity, constitution,
permissions, conversations, provenance and history belong to the library: not
to OpenClaw or to the chosen model. It is not a privileged authority; the person
can disable it, rename it, change its model or replace the runtime. Other agents
can also enter through MCP with their own identities and credentials. What
transfers remains the separation between the sovereign corpus, the application
that governs it, and the replaceable agents authorized to collaborate with it.

The project now seeks to take that situated experience into a collective,
testable conversation. That the system has served to examine its own
construction is a valuable precedent; it does not by itself show that the
configuration generalizes without friction. That has to be tested with other
people, corpora and university contexts.

## Learn about VERA

The repository is documented primarily in English for international
visibility. The living public documentation in Spanish is the original and
most current product source at [vera.mediafranca.net](https://vera.mediafranca.net):

- [Overview](https://vera.mediafranca.net/vera/)
- [Manual](https://vera.mediafranca.net/vera-manual/)
- [Principles](https://vera.mediafranca.net/vera-principios/) and [ethical stance](https://vera.mediafranca.net/vera-postura-etica/)
- [Roadmap](https://vera.mediafranca.net/vera-roadmap-de-producto-y-desarrollo/)
- [Architecture](https://vera.mediafranca.net/vera-arquitectura/)
- [Security](https://vera.mediafranca.net/vera-seguridad/)
- [Try and install](https://vera.mediafranca.net/vera-probar-e-instalar/)

VERA is currently a **research alpha**: it runs on real corpora and a library
can be constituted as personal or collective. Each installation keeps a
sovereign graph; collaboration uses authenticated people, bounded surfaces and
explicit permissions. It is not yet a production-ready general multi-user
service.

> [!WARNING]
> The private application listens on loopback by default. Do not expose that
> port directly to the Internet: passkeys and human sessions do not replace a
> reviewed network boundary, TLS and an exposure policy. Read
> [Security](SECURITY.md) and [Exposing VERA](docs/exponer-vera.md) before
> changing the network boundary.

## Install VERA

### In three steps

1. **Download VERA Desktop** for Windows, macOS or Linux from the
   [latest release](https://github.com/mediafranca/vera/releases/latest).
2. **Constitute the library.** VERA asks how you want to appear, the library's
   name, whether it is personal or collective, and the editable name of its
   librarian. The governed starter ontology is created with it.
3. **Start the librarian** from **VERA Centre → Library agent**. Choose a local
   model or an OpenAI-compatible endpoint, review its permissions and enable
   the runtime. Other agents can connect through **MCP** with their own
   revocable identity and credential.

The AI should first run `vera_quien_soy`: this lets you check the identity and
scopes it connected with before letting it read or write. A Conecta URL does
not open the library on its own; each client needs its own revocable
credential.

The ontology has three deliberately separate layers. VERA's kernel supplies
stable identity, provenance, validation and history. A governed starter
ontology provides an understandable, editable vocabulary instead of an empty
schema; its properties have stable declaration identities plus Spanish and
English labels. Each library then grows its local ontology in place. Updating
VERA may add missing starter labels, but never overwrites labels or definitions
the library has already chosen.

There are two ways to install, depending on what you need.

### Desktop application (recommended)

The simplest way to try VERA without touching code: a constituted library,
an embedded agent runtime and an explicit update check in **VERA Centre →
Library → VERA Desktop**.

**[Download the latest release](https://github.com/mediafranca/vera/releases/latest)**
from GitHub Releases. The **Linux** installer (AppImage or deb) does not
require platform code signing. Every distributed installer has a **keyless
Sigstore signature**, a GitHub attestation and SHA-256 checksums, so its build
identity and integrity can be verified. The **Windows and macOS** applications
are still published **without Authenticode or Apple notarization**, labelled
"(sin firmar)": obtaining those platform identities
identity or Apple notarization is not currently feasible for VERA's
maintainer. The operating system will warn about this (SmartScreen or
Gatekeeper) before letting you open it; instructions for installing anyway are
in [Installing on Windows](docs/instalacion-windows.md#instalar-sin-firma) and
[Distributing VERA Desktop](docs/distribucion-escritorio.md#instalar-sin-firma).

VERA is still evolving quickly. While Windows and macOS builds lack platform
signing, VERA does not replace itself automatically. Use **Check for updates**
inside VERA Desktop; when a newer stable release exists, the control opens its
download page. Read its notes and install it over the previous version.
**Updating the program
does not replace the memory:** Windows, macOS and Linux keep the corpus outside
the application files and reopen the same database after the update.

On Windows, run `VERA Setup <version> (sin firmar).exe` again; there is no need
to uninstall first. The portable edition is the exception that needs care:
`VeraData` lives next to the executable, so replace the portable build inside
the same folder or keep that folder when moving it. Opening the new portable
build in another directory does not delete the previous memory, but VERA will
not find it there and will start as a fresh installation.

### From source

Requires Node.js 24 or later.

```sh
git clone https://github.com/mediafranca/vera.git
cd vera
npm install
cp .env.example .env          # set VERA_OWNER and VERA_OWNER_NAME
npm run build
npm run serve                 # http://127.0.0.1:4173
```

Before writing to your own instance, follow the
[portability](docs/portabilidad.md) guide: the initial identity determines who
signs the graph's operations, and it explains why you should **fork** before
cloning. Development also requires the Allium validator and the steps in
[CONTRIBUTING.md](CONTRIBUTING.md).

```sh
npm run spec
npm run typecheck
npm test
```

## Working with AI

The library agent is a governed identity, not a captive model. VERA Desktop
includes a replaceable runtime that loads its active constitution, uses the
chosen model and records receipts for its work. Any external client that speaks
[MCP](https://modelcontextprotocol.io/) —Claude Code, Claude Desktop, Codex,
Gemini CLI, LM Studio and others— can also connect through the same door with
its own identity and credential. The full guide is in
[Connecting an AI](docs/conectar-una-ia.md).

The canonical source for the installable agent plugin lives in
[`packages/agent-plugin`](packages/agent-plugin). It bundles the librarian skill
with the remote MCP declaration. Its one-click cloud installation remains
blocked until VERA Conecta serves the universal OAuth endpoint declared by the
package; the current per-installation bearer route remains the pilot path.

- **Local client:** connect over `stdio` or loopback; data does not need to go
  through a relay.
- **Remote client with a bearer token:** enable
  [VERA Conecta](https://vera.mediafranca.net/vera-conecta/), authorize an
  access from VERA Desktop and configure the URL
  `https://conecta.mediafranca.net/v/<id>/mcp`.
- **Client that requires OAuth:** not yet supported by VERA Conecta. The
  documentation says so explicitly instead of faking an integration.

VERA Conecta carries requests while Desktop is connected. It does not host a
copy of the graph. Cloudflare and the relay are part of the path and may
process content in transit, but the service does not persist pages, blocks,
prompts or MCP responses.

## Capturing from the browser

[VERA Clip](https://github.com/mediafranca/vera-clip) places selections and
articles directly into the local VERA. It acts as a tool delegated by the
owner —not as another author— through a revocable capability that only allows
capture. The ordinary path uses `localhost` and does not go through the
Internet; [VERA Conecta](https://vera.mediafranca.net/vera-conecta/) is the
fallback when the browser is on another computer. The guide is in
[VERA Clip: capturing into the local VERA](docs/vera-clip.md).

## Accessibility

VERA targets [WCAG 2.2](https://www.w3.org/TR/WCAG22/) level AA for its web
and desktop interface. It does **not** yet claim conformance: no full audit
has been carried out.

Current practice: native semantic HTML elements (`<button>`, `<nav>`,
`<input type="search">`) instead of custom widgets, ARIA attributes where
native semantics fall short, visible focus styles and respect for
`prefers-reduced-motion`. Known gap: reparenting a block by dragging its
bullet has no keyboard equivalent yet. Accessibility barriers are treated as
defects; please report them as [issues](https://github.com/mediafranca/vera/issues/new/choose).

## Code documentation

The [technical index](docs/README.md) gathers implementation architecture, MCP
connection, portability, exposure, test obligations and work plans. The
[Allium specifications](specs/) are the source of truth for behaviour. Most
technical documentation is in Spanish.

## Two ways to participate

### Use the published application

Download VERA Desktop, constitute a real library, and use it for your own
purposes. This community contributes by describing friction, testing promises,
and discussing what a sovereign memory should become. You do not have to start
by programming.

### Work from a live checkout

Clone or fork the repository, run VERA locally, adapt it on a short-lived
branch, and open a pull request to `main`. This is the preferred route for
code, specifications, documentation, translations, and tests.

- use [Discussions](https://github.com/mediafranca/vera/discussions) for
  questions, early proposals and design conversations;
- open an [issue](https://github.com/mediafranca/vera/issues/new/choose) when
  there is a reproducible defect or a sufficiently defined task;
- read [CONTRIBUTING.md](CONTRIBUTING.md) before opening a pull request: every
  PR uses its own branch, targets `main`, increments SemVer, and preserves the
  Allium guarantees;
- see [GOVERNANCE.md](GOVERNANCE.md) for how decisions are made,
  [SUPPORT.md](SUPPORT.md) for getting help and
  [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md) for community rules.

Security reports follow a private channel described in [SECURITY.md](SECURITY.md).

## Related projects

- [**VERA**](https://github.com/mediafranca/vera) governs the corpus, identity,
  provenance, and local operations.
- [**VERA Conecta**](https://github.com/mediafranca/vera-conecta) is the shared
  bridge to remote MCP clients and narrow capture transport; it hosts no graph.
- [**VERA Clip**](https://github.com/mediafranca/vera-clip) captures deliberate
  browser selections and articles through a revocable capability.

Their versions evolve independently. A matching number does not assert
compatibility; the cross-repository journey must work end to end.

## License

VERA is released under [GNU AGPL-3.0-only](LICENSE). See also
[LICENSE_EXPLAINED.md](LICENSE_EXPLAINED.md), [AUTHORS.md](AUTHORS.md),
[CONTRIBUTING.md](CONTRIBUTING.md) and [NOTICE](NOTICE).

<p align="center">
  <img src="packages/web/public/assets/raised-fist.svg" width="104" alt="Raised fist">
</p>

<p align="center"><strong>Digital sovereignty</strong></p>

<p align="center">
  <small>Raised fist: Eugenio Hansen, OFS — own work,
  <a href="https://creativecommons.org/licenses/by-sa/4.0/">CC BY-SA 4.0</a>, via
  <a href="https://commons.wikimedia.org/w/index.php?curid=65787095">Wikimedia Commons</a>.</small>
</p>

<div align="center">
  <img src="https://raw.githubusercontent.com/mediafranca/mediafranca.github.io/refs/heads/main/assets/logo/mf.svg" width="72" alt="MediaFranca">
  <p>
    <a href="https://github.com/mediafranca/vera">VERA</a> ·
    <a href="https://github.com/mediafranca/vera-conecta">VERA Conecta</a> ·
    <a href="https://github.com/mediafranca/vera-clip">VERA Clip</a>
  </p>
  <p>Three repositories, one <a href="https://mediafranca.net/">MediaFranca</a> initiative.</p>
  <p>
    <a href="https://github.com/mediafranca/vera/actions/workflows/desktop.yml"><img src="https://github.com/mediafranca/vera/actions/workflows/desktop.yml/badge.svg" alt="Desktop CI"></a>
    <a href="https://github.com/mediafranca/vera/releases"><img src="https://img.shields.io/github/v/release/mediafranca/vera?include_prereleases" alt="GitHub release"></a>
    <a href="LICENSE"><img src="https://img.shields.io/github/license/mediafranca/vera" alt="License"></a>
    <a href="https://github.com/mediafranca/vera/discussions"><img src="https://img.shields.io/github/discussions/mediafranca/vera" alt="Discussions"></a>
    <a href="https://github.com/mediafranca/vera/issues"><img src="https://img.shields.io/github/issues/mediafranca/vera" alt="Open issues"></a>
    <a href="https://github.com/mediafranca/vera/commits/main"><img src="https://img.shields.io/github/last-commit/mediafranca/vera" alt="Last commit"></a>
  </p>
</div>
