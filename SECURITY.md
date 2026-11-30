[Español](SECURITY.es.md)

# Security

The public security model lives at
[VERA — Seguridad](https://vera.mediafranca.net/vera-seguridad/). This document
keeps repository warnings and the reporting channel.

Vera holds personal memory. Defects in isolation, credentials, scopes,
publication, or provenance may expose a corpus or attribute an operation to the
wrong hand.

## Current status

The latest release and `main` are a research alpha. The private application
listens on `127.0.0.1` by default. **Do not expose that port directly to the
Internet or bind `VERA_HOST` to a public interface.** Use a reviewed TLS and
authentication boundary. Passkeys and human sessions do not turn the private
loopback server into a hardened public service.

Vera Conecta is the supported community route for remote MCP access. It uses an
outbound Desktop connection and per-client revocable grants. The relay is in
the transport path and terminates TLS; it minimizes and does not persist corpus
payloads, but this is not end-to-end cryptographic invisibility.

## Reporting a vulnerability

Report privately to `contacto@mediafranca.net` with:

- affected version or commit;
- operating system and deployment shape;
- reproducible steps and impact;
- the smallest safe evidence needed to understand the issue.

Do not send credentials, recovery packages, full databases, personal corpora,
or raw production logs unless a secure exchange has been explicitly arranged.
Do not open a public Issue before the exposure has been contained.

## Response and disclosure

MediaFranca will acknowledge receipt when possible, assess scope, preserve
evidence, and coordinate a fix and disclosure. No response-time SLA is
promised. A report may be declined when it only concerns unsupported public
exposure, social engineering without a product defect, or denial of service
that requires prior access to the host.

## Supported versions

Security work targets the current `main` and latest published release. Older
research builds may receive migration guidance rather than patches.
