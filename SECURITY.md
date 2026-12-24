# Security Policy

## Threat Model & Guarantees

Puncta is a Manifest V3 Chrome extension designed to run **100% locally with zero network access**:

- Strict MV3 Content Security Policy (`connect-src 'none'; script-src 'self'; object-src 'none'; frame-src 'none'; base-uri 'none'; form-action 'none'; img-src 'self'`).
- Minimal required permissions (`storage`, `alarms`). Bookmarks (`bookmarks`, `favicon`) and Pomodoro system alerts (`notifications`) are opt-in `optional_permissions`.
- Strict URL validation (`http:`, `https:`, `mailto:` only); unsafe schemes (`javascript:`, `data:`, `vbscript:`, `file:`) are stripped to inert text.
- Zero external servers, zero analytics/telemetry SDKs, and deterministic local builds.

## Reporting a Vulnerability

If you discover a security issue (e.g., XSS, CSP bypass, permission escalation, or data-loss bug), please **do not** open a public issue with exploit details.

Instead, report it privately via [GitHub Security Advisories](https://github.com/whois-cat/puncta/security/advisories/new) on this repository. Include reproduction steps and affected browser/extension versions.
