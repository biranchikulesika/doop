# Security Policy

## Reporting a Vulnerability

If you discover a security or privacy vulnerability in **Doop**, please report it responsibly instead of opening a public GitHub issue.

- **Email**: [doop@kulesika.in](mailto:doop@kulesika.in)
- **Subject**: `[Security] <short summary>`

Please include steps to reproduce, affected version or commit, and any relevant logs. You can expect an initial response within 72 hours.

## Supported Versions

Security fixes are applied to the latest release on `main` and active development on `develop`.

## Privacy & Local Processing Guarantees

Doop is designed to run 100% on-device:
- Photos, videos, location metadata, and face/pet embeddings are stored only in the app's private local SQLite database and never leave the device.
- No telemetry, analytics, or cloud biometric APIs are used.
- Please report any behavior that could leak local media, database files, or keystore material as a high-priority security issue.
