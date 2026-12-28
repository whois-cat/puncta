# Security

## Found something?

Please don't open a public issue. Report it through [GitHub Security Advisories](https://github.com/whois-cat/puncta/security/advisories/new) with steps to reproduce and your browser and extension versions.

XSS, CSP bypasses, permission problems and anything that loses user data all count.

## What Puncta relies on

- A strict CSP: `connect-src 'none'`, `script-src 'self'`, no frames, no objects, no form targets.
- Two required permissions, `storage` and `alarms`. Everything else is optional and asked for when needed.
- Links limited to `http:`, `https:` and `mailto:`. Anything else becomes plain text.
- No server and no telemetry. Browser sync (Chrome Sync or Firefox Sync) is the only way data leaves the device on its own, and Local-only mode turns it off.
