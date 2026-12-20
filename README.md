# Chat Connection

A privacy-focused one-to-one messenger with verified end-to-end encryption, permanent invitation blocking, encrypted local history and consent-based shared-room discovery.

Free Render preview: [chat-connection](https://chat-connection.onrender.com). Username/password registration and login are live. The preview sleeps when idle and its free database expires 30 days after creation. Local accounts and history are not copied to this separate deployment. The app has not been independently security-audited. See [validation status](docs/IMPLEMENTATION.md) and the [release gates](docs/DEPLOYMENT.md#release-gates).

## Run locally

Install Node.js 24 and pnpm 11.25.0, then run from this directory:

```sh
pnpm install --frozen-lockfile
pnpm db:generate
pnpm dev:local
```

Open **http://127.0.0.1:5173**. The local runner starts the frontend, API, Socket.IO and a persistent PostgreSQL WASM database. No separate database or SMTP credentials are needed for this mode. It binds only to loopback and stores development data in ignored `.local/` files. This is a development environment, not a production database.

1. Create an account using a unique username and a password of at least 12 characters, then sign in. No email or verification code is required. Existing accounts use their original username and password, even if email verification was never completed.
2. In Privacy & security, create an encrypted vault using a separate passphrase of at least 16 characters. Your login password cannot recover it.
3. In a second browser profile or private window, create another account and vault.
4. Create a Shared space, share its code manually, and join from the other account. Rooms expire after 15 minutes. Send and accept an invitation.
5. Compare the full safety number independently on both screens and confirm only when they match. Then exchange messages.

Browser notifications, presence, discoverability, read receipts and WebRTC are opt-in. WebRTC may expose network addresses to the partner. Stop the runner with Ctrl+C.

## Account access

Usernames are case-insensitive and contain 3–24 letters, numbers or underscores. The username is the public name for new accounts. Keep your password safe: email verification and password recovery are unavailable in this mode. Existing account data and display names are preserved.

SMTP is not used by the application. Previously saved credentials remain in the ignored `.env` file; the standalone `pnpm mail:check` utility remains available for operator diagnostics only.

## What is included

- Username/password registration and login, Argon2id password hashing, revocable sessions and account deletion.
- Atomic invitations: `PENDING → ACCEPTED` or `REJECTED_BLOCKED → UNBLOCKED`. A rejected account remains blocked across refreshes and sessions until the recipient unblocks it.
- Strict authorization for REST and WebSocket signalling; content-free notifications and user-controlled presence.
- Browser libsodium authenticated encryption, manually verified safety numbers and separate passphrase-encrypted local vaults.
- Ciphertext-only server relay/history, encrypted IndexedDB history, pagination, receipts, idempotent retries and persistent local deletion markers.
- Shared room codes and optional encrypted WebRTC DataChannels. The server persists each ciphertext first for authorization and offline recovery; the peer channel delivers an additional copy when available.
- Responsive light/dark interface, privacy information, settings, session management and notification controls.

## Important limits

This initial version has **no forward secrecy**, post-compromise security or post-quantum protection. It supports one active messaging identity per account. Replacing an identity requires peers to verify again; old server ciphertext is not recoverable with the new key. An unlocked compromised browser, extension or malicious frontend can expose plaintext. Read the [cryptographic design](docs/CRYPTOGRAPHY.md).

A shared code does **not** prove proximity or a five-metre distance. The web app does not scan or advertise Bluetooth. Native BLE/Wi-Fi support is a future adapter, not an implemented feature. There are no attachments, camera, microphone, location, clipboard or file-access features, trackers or silent backups.

Messages expire from server retrieval after 30 days; cleanup runs each minute. Local history lasts until explicitly deleted or browser storage is cleared. Deletion cannot remove another participant’s local copies. Blocks do not expire. Lost browser storage or vault passphrases can permanently lose history. Deployment backup and operational-log retention must be configured by the operator.

## Development and verification

```sh
pnpm typecheck
pnpm test
pnpm exec playwright install chromium
pnpm test:browser
pnpm build
pnpm test:built
pnpm audit
```

Default integration tests use PGlite with the application SQL migrations and one database connection. For real transaction/concurrency validation, set `TEST_DATABASE_URL` to a disposable PostgreSQL 17 database with `test` in its name and run `pnpm test`. Tests add synthetic accounts/data; never point this setting at production. CI is configured to use native PostgreSQL.

For your own development PostgreSQL environment, copy `.env.example` to `.env`, replace placeholders, run `pnpm db:migrate`, then `pnpm dev`. Production uses `pnpm build`, `pnpm db:migrate`, and `pnpm start` with the environment documented in [Render deployment](docs/DEPLOYMENT.md). Never put secrets in `VITE_*` variables.

## Project map

| Location             | Responsibility                                                              |
| -------------------- | --------------------------------------------------------------------------- |
| `apps/web`           | React interface, browser privacy controls and direct-channel lifecycle      |
| `apps/server`        | Auth, invitations, blocks, ciphertext relay, rooms and notifications        |
| `packages/crypto`    | Established libsodium APIs and encrypted local persistence                  |
| `packages/contracts` | Shared strict request/envelope schemas                                      |
| `packages/discovery` | Discovery adapter interface and room-code implementation                    |
| `prisma`             | Normalized PostgreSQL schema, constraints and migrations                    |
| `tests`              | Integration, functional security, crypto/storage and browser tests          |
| `docs`               | Architecture, encryption, release instructions and actual validation record |

See [architecture](docs/ARCHITECTURE.md), [API and operations](docs/OPERATIONS.md), and [deployment](docs/DEPLOYMENT.md).
