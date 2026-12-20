# Implementation record

The architecture was approved before implementation. This file records checks actually run; it is not a certification or external security audit.

## Phase 1 — project and authentication

Implemented the TypeScript frontend/server layout, Prisma PostgreSQL schema and migration, registration and email verification, Argon2id passwords, one-use password resets, revocable database sessions, origin and CSRF enforcement, session management APIs, and the responsive authentication interface.

Files: root package/build/test configuration; `prisma/schema.prisma`; `prisma/migrations/0001_auth`; `apps/server/src/{config,db,errors,mail,auth,app,main}.ts`; `packages/contracts/src/auth.ts`; `apps/web` authentication interface; `scripts/database.ts`; `scripts/local-db.ts`; `tests/{global-setup,helpers,auth.test}.ts`.

Validation: 5/5 authentication integration tests, TypeScript and frontend production build passed. Native PostgreSQL initialization was blocked by the Windows host's administrative token, including when using the native restricted launcher. Local integration tests therefore use the PostgreSQL WASM engine (PGlite) with the application SQL migrations. Native multi-connection concurrency validation remains a separate release gate using TEST_DATABASE_URL in CI. No operating-system user or service was created.

## Phase 2 — database and invitations

Implemented the normalized messaging schema, transactional pair locks, recipient-only acceptance, canonical pairs, partial unique indexes and a deferred two-member conversation constraint. Files: `prisma/schema.prisma`, migrations `0002_messaging` and `0003_constraints`, `apps/server/src/{pairs,invitations,app}.ts`, `tests/invitations.test.ts`.

Validation: TypeScript and 2/2 integration tests passed. An initial concurrent-request test failed because PGlite's multiplexer cannot reproduce native multi-connection transactions. The local database pool now uses one connection; CI uses a real PostgreSQL pool. Local simultaneous-request success is not native lock validation.

## Phase 3 — rejection and blocking

Implemented permanent directional blocks, atomic rejection, recipient-only unblocking, fresh invitations after unblock and reciprocal-block protection. Files: `apps/server/src/{blocks,invitations,app}.ts`, `tests/blocks.test.ts`.

Validation: TypeScript and 2/2 integration tests passed, including new-session/direct-API attempts and attempts by the sender to remove the recipient's block.

## Phase 4 — notifications and sessions over WebSockets

Implemented content-free durable notification history, read ownership, preferences, a transactional event outbox, origin-checked Socket.IO handshakes, per-event session validation, session-expiry checks, immediate revocation disconnection, and consent-controlled presence. Files: `apps/server/src/{events,notifications,realtime,app,main,invitations,blocks}.ts`, `tests/{notifications,realtime}.test.ts`.

Validation: TypeScript, 2/2 notification tests and 1/1 real Socket.IO test passed. Anonymous sockets were rejected; invitation delivery and session-revocation disconnection were observed.

## Phase 5 — encryption and identity management

Implemented libsodium authenticated encryption, unique random nonces, context-authenticated envelopes, identity fingerprints and paired safety numbers, Argon2id-protected local vaults, XChaCha20-Poly1305 local records, public-key-only APIs and explicit password-authenticated identity replacement. Files: `packages/crypto/src/index.ts`, `packages/contracts/src/messages.ts`, `apps/server/src/keys.ts`, `tests/crypto.test.ts`.

Validation: 6/6 cryptographic integration tests passed. A libsodium type-signature mismatch was corrected by supplying the documented null hashing key; TypeScript then passed. No claim of an audited Haven protocol or forward secrecy is made.

## Phase 6 — chat and local persistence

Implemented ciphertext relay/history/receipts, authenticated message ownership, idempotent retries, nonce uniqueness, block enforcement, encrypted IndexedDB vault/history/pins, durable local deletion markers, a responsive dashboard, identity verification, notification preferences, session management and local vault locking. Files: `apps/server/src/messages.ts`, `packages/crypto/src/storage.ts`, `apps/web/src/{App,Dashboard,Privacy,types,style.css}`, `scripts/dev.ts`, `tests/{messages,storage}.test.ts`, `tests/browser/chat.spec.ts`, `playwright.config.ts`.

Validation: TypeScript, production build, message/identity integration tests, IndexedDB persistence tests and the two-browser end-to-end flow passed. Browser checks verify ciphertext request bodies, independently matching safety numbers, restored history after refresh and a mobile layout without horizontal overflow. Local conversation deletion/hiding, restore-list behavior and device-data erasure were added during hardening.

## Phase 7 — shared-room discovery and WebRTC

Implemented expiring shared rooms, server-side code hashing, discoverability consent, blocked-user filtering, room membership/capacity checks and a modular discovery adapter. Optional data channels require both users' consent, accepted membership, active verified identities and authorized signalling. REST ciphertext persistence precedes direct delivery, preserving authorization and offline history. Files: `apps/server/src/{discovery,transport,realtime,messages}.ts`, `packages/discovery/src/index.ts`, `apps/web/src/{Dashboard,useDirectChannel}.tsx` (the hook is `.ts`), and `tests/{discovery,transport}.test.ts` plus the browser flow.

Validation: room discovery and signalling authorization tests passed. The browser flow created/joined a room, sent/accepted an invitation, compared safety numbers, established actual Chromium DataChannels and exchanged an encrypted message. No BLE or physical distance capability is claimed. Public TURN/NAT traversal has not been tested.

## Phase 8 — hardening and verification

Implemented persistent account rate limits, account deletion with reauthentication and session revocation, content-free security event logs, periodic retention cleanup, stronger relational constraints, SMTP file/URL-access restrictions, notification-cursor ownership and explicit rejection of delayed operations using a locked identity. Added local conversation hiding/restoration, notification pagination, accessible dialog labels and corrected low-contrast text/status semantics. The dashboard is loaded separately from the sign-in bundle.

Files: `apps/server/src/security.ts`, migration `0004_hardening`, changes to auth/config/keys/mail/notifications/app/main; encrypted-storage and vault lifecycle changes; `apps/web/src/{App,Brand,Dashboard,Privacy,style.css}`; `tests/security.test.ts` and expanded invitation/message/crypto/storage/browser tests; dependency manifest/lockfile fixes.

Validation: **30/30 unit and integration tests across 11 files passed**, including simultaneous opposite-direction invitations, simultaneous accept/reject requests, persistent rejection blocks, revocation, authorization, ciphertext-only persistence, authenticated library integration, local deletion, retention and locked-vault handling. TypeScript passed. The **two-browser Chromium flow passed** with axe checks for login, settings, verification dialog, desktop/mobile chat and dark mode. No automatic notification permission request was observed; source checks reject prohibited browser APIs/uploads. Automated accessibility checks are not a full manual accessibility certification.

Initial runs caught a database lock-result query issue in account deletion, low-contrast text, an invalid ARIA label on the receipt icon and a missing icon import after splitting the dashboard. These were fixed. A development-only dependency-optimization reload reset the browser flow; explicit dependency prebundling fixed it, and the stable rerun passed. Earlier excessive dashboard refetching was reduced to prevent normal chat activity exhausting the API request limit.

Dependency audit initially reported mail-library advisories, a vulnerable transitive `effect` version and a low-severity development `esbuild` advisory. Updated Nodemailer and applied compatible dependency overrides; the complete audit subsequently reported **no known vulnerabilities**. This reflects the registry's advisory state at validation time, not proof of absence of vulnerabilities.

Local integration tests use PostgreSQL WASM with one connection. A native PostgreSQL binary initialized and started in a restricted Windows process, but backend socket duplication failed under the host's process restrictions. That attempt was stopped and its processes cleaned up. Native concurrent-transaction behavior remains a release gate in the provided PostgreSQL 17 CI workflow.

## Phase 9 — Render preparation

Added `render.yaml` for a single HTTPS frontend/API service with PostgreSQL, validated production environment requirements, migration/build/start commands and database-aware readiness. Added `.github/workflows/ci.yml`, `.env.example`, `README.md`, `docs/DEPLOYMENT.md`, `docs/OPERATIONS.md`, expanded architecture/design documentation and `scripts/smoke-built.ts`.

Production frontend/server builds pass. The compiled-server smoke test also passed: it started `dist/server/main.js`, served the actual built frontend with CSP, registered/verified/signed in a user and created an encrypted vault without CSP or browser runtime errors. This local test uses HTTP loopback and development mail; Secure production cookie attributes are tested separately, and live HTTPS/SMTP still require deployment verification.

The build reports a nonblocking large dashboard chunk warning (approximately 715 KB before compression, largely the encryption runtime) and third-party comment-annotation warnings. The sign-in bundle is approximately 237 KB before compression. No warning was suppressed to imply a clean build.

Render has **not** been deployed or verified. Native PostgreSQL CI, provider SMTP, public TURN traversal, real HTTPS/WSS deployment behavior and independent review remain explicitly documented release gates. The local checks do not replace those gates.

## Follow-up — email verification OTP

Replaced verification links with six-digit email codes, a 10-minute expiry, email-bound keyed digests, one-time transactional consumption, persistent challenge/account attempt limits and limited resends that invalidate the previous code. Added the code-entry/resend interface, preserved leading zeros, and provided a recovery path for retired verification links. Existing verified accounts remain verified; password-reset links keep their existing behavior.

Files: `apps/server/src/{auth,verification}.ts`, `packages/contracts/src/auth.ts`, `prisma/schema.prisma`, migration `0005_email_verification_otp`, `apps/web/src/App.tsx`, auth/test helpers, `tests/verification.test.ts`, `tests/browser/verification.spec.ts`, browser chat fixtures, compiled smoke script, README and operations guide.

Validation: 35/35 unit/integration tests passed. The focused OTP tests also passed after making the cross-account test deterministic. Both browser flows passed, including OTP registration, resend replacement, rejection of the old code, successful verification/sign-in, accessibility, and the original encrypted-chat flow. TypeScript, the production build and the compiled-server OTP/vault smoke test passed. Provider SMTP delivery remains unverified; local tests use the development inbox.

## Follow-up — local email delivery configuration

Diagnosed missing outbound mail: the local launcher forced development mode and no SMTP account was configured. Updated it to load root `.env` mail settings, added explicit local-inbox messaging to the verification screen, validated provider credentials/sender settings and added `pnpm mail:check` for connection/authentication checks without sending email. Browser tests remain isolated from real SMTP credentials. Added bounded SMTP connection timeouts and fixed diagnostics that do not expose credentials or server response text.

Validation: TypeScript and 18 targeted mail/authentication/security/OTP tests passed, plus the browser verification/resend/accessibility flow. The connection checker correctly reports that SMTP is not configured. Real delivery remains blocked until the operator supplies SMTP credentials and an approved sender locally; no provider email was sent or claimed as delivered.



## Follow-up — username and password access

Changed registration and login to username/password only. New accounts need no email; existing accounts retain their username, password, display name, sessions and chat data, including accounts that never completed email verification. Usernames are normalized consistently for lookup, uniqueness and persistent attempt limits. Registration reports duplicate usernames without replacing accounts.

Migration 0006_username_auth makes email nullable and invalidates retired email verification/reset challenges. Removed email verification and reset endpoints/screens, the development mailbox and the runtime SMTP dependency. Password recovery is unavailable in this mode. Saved SMTP credentials remain local and are unused by the application; the standalone connection diagnostic is retained. Updated privacy, API, setup and deployment documentation.

Validation: 37/37 unit/integration tests passed, including existing pending accounts, case normalization, duplicate handling, generic login failures, CSRF/origin checks, persistent login limits and retired routes. Both Chromium browser flows passed with accessibility checks, username-only registration/login, encrypted chat, history reload and mobile layout. Browser tests now select the existing test-mode limits because two automated users share an IP; normal application limits are unchanged. The final production build and compiled-server registration/login/vault smoke test passed. Local Haven was restarted with the migration; no production deployment was performed.


## Follow-up — Render free preview deployment

On 20 December 2026, deployed chat-connection at https://chat-connection.onrender.com from commit d7cbc5b on codex/render-deploy. The user selected the free preview and requested the GitHub repository be public. Repository: https://github.com/Pallab-Bala2025/chat-connection. Local SMTP credentials, auth secrets, databases and test artifacts were excluded from Git; a source scan confirmed no local secret values were included.

GitHub Actions run 50608530486 passed the complete workflow against native PostgreSQL 17, including integration tests, Chromium flows, production build, compiled-server smoke and dependency audit. Render created the free PostgreSQL database and Node service in Singapore using the Blueprint. The application validates Render's assigned HTTPS origin through RENDER_EXTERNAL_URL, with APP_ORIGIN available as an explicit override.

Verified the live username/password interface in the browser and tested database readiness, account registration/login, production Secure/HttpOnly/SameSite cookies, foreign-origin rejection, deletion of the disposable test account and session revocation over HTTPS. No local users or chat histories were migrated. Free-tier idle sleep and 30-day database expiry were disclosed and accepted. Public TURN traversal and independent security review remain unverified.
