# Security Policy

## Supported Versions

Production use is supported when the deployment checklist in `README.md` is completed and the application is validated in a staging environment with the real PostgreSQL, Redis, SMTP, OAuth, WebAuthn, TLS, backup, and monitoring configuration.

## Reporting a Vulnerability

Do NOT open a public GitHub issue for security reports. Report privately: use GitHub's "Report a vulnerability" (Security Advisories) on this repository if available, or contact the maintainers directly (add your security contact email here before publishing this repository).

Please include reproduction steps and do not disclose the issue publicly until it has been addressed.

## Security Features

- **Argon2id** password hashing with per-user salt + global pepper
- **PASETO v4** tokens (local+public) with refresh rotation and reuse detection
- **Double-CSRF** protection synced between Express and Next.js
- **Rate limiting** per session with adaptive account lockout; invitation acceptance is limited per invitation, password-reset requests per account and password-reset completion per reset token, with bucket names derived as HMAC-SHA-256 under `RATE_LIMIT_KEY_SECRET` (mandatory in production; see `threat_model.md` §1.1 and §1.2)
- **Audit logging** of all security events (IP, user-agent, timestamp)
- **CSP headers** via Helmet
- **MFA** recovery codes, WebAuthn passkeys, push notifications

## Responsible Disclosure

If you find a vulnerability, please report it privately via email or issue.
