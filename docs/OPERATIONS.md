# API and operational behavior

## Authentication and request boundaries

Browser API calls use `credentials: include`. Obtain the CSRF token from `GET /api/auth/csrf`, then send it as `X-CSRF-Token` on mutations together with the exact configured `Origin`. The token cookie is HttpOnly; JavaScript receives the token through the response. Authenticated mutations also check its hash against the session. Production cookies use the `__Host-` prefix, `Secure`, `HttpOnly`, `SameSite=Strict` and root path. Session lifetime is seven days. Session revocation disconnects authenticated sockets.

No API accepts plaintext message text or encryption private keys. The strict envelope contract is in `packages/contracts/src/messages.ts`. Public profile responses contain only ID, username and display name.

| API group            | Routes / behavior                                                                                                            |
| -------------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| `/api/auth`          | POST `register`, `login`, `logout`, `logout-all`; GET `csrf`, `me`, `sessions`; DELETE `sessions/:id`, `account`             |
| `/api/invitations`   | GET history, POST invitation; POST `:id/accept` and `:id/reject`                                                             |
| `/api/blocks`        | GET owned blocks, POST `{userId}`; DELETE `:userId` removes only caller's block                                              |
| `/api/settings`      | GET/PATCH notification and privacy preferences                                                                               |
| `/api/notifications` | GET paginated history; POST `read` with optional owned notification ID                                                       |
| `/api/keys`          | GET `me`, GET `conversation/:id`, POST public identity (explicit replacement requires password)                              |
| `/api/conversations` | GET accepted conversations; GET/POST `:id/messages`; GET `:id/messages/:messageId`; POST `:id/receipts`; GET `:id/transport` |
| `/api/discovery`     | GET `current`; POST `rooms` (create, or join with `code`); GET/DELETE `rooms/:id`                                            |
| Operational          | GET `/health` and `/ready`                                                                                                   |

Validation errors return 400; missing authentication 401; unavailable connections/blocked operations 403; inaccessible resources 404; duplicate/conflicting operations 409; rate limits 429. Errors do not include database parameters or secret fields. Check source schemas for request shapes.

## Concurrency and authorization

Registration accepts `{username, password}` and returns 201, or 409 if the username is taken. Login accepts `{username, password, label?}`. Usernames are trimmed and normalized to lowercase; passwords are unchanged. Login attempts are limited by normalized username across browser sessions. New accounts require no email, and existing accounts can sign in regardless of their old email-verification state.

Migration `0006_username_auth` makes email nullable and invalidates retired verification/reset challenges without removing accounts, display names, sessions or chat data. Email verification, email reset, mail-status and development-inbox endpoints are removed. Password recovery is unavailable. SMTP is not required or used by the running application.

Invitations, acceptance/rejection, blocks, ciphertext sends and signalling use a canonical account-pair advisory lock inside a PostgreSQL transaction. Partial unique indexes enforce one pending invitation per pair and one active identity per account. Deferred triggers require exactly two members matching the conversation pair. Message sender membership and identity references have foreign keys. Only the recipient can accept/reject; only the blocker can remove their block. Reciprocal blocks remain independently effective.

Authenticated sockets join only server-selected account/session rooms. They cannot select arbitrary rooms or send chat messages outside REST authorization. Each inbound packet and periodic session check revalidates authentication. Signalling checks membership, both direct-connection preferences, active identity versions and blocks. Payload sizes and per-socket signalling rates are limited. An application restart loses transient presence/signalling; clients reconnect and fetch durable notifications/ciphertext.

The transactional outbox carries notification IDs, refresh hints and transport invalidation, never message text. Events can be duplicated after a crash; durable IDs and client refetching make this safe. The initial deployment runs one process. A disconnected client still receives persisted notification/history state after reconnect.

## Rate limits

Production IP limits: 300 API requests/minute and 20 authentication attempts/15 minutes. Account limits persist in PostgreSQL: 10 login attempts/15 minutes and five identity-replacement or account-deletion attempts/15 minutes. Account identifiers are HMACed in throttle rows. Successful logins count toward the window, making abuse costly at the expense of a temporary account lockout if somebody targets it. Shared-network users also share IP budgets. Adjust only with observed usage and abuse controls; test-mode IP thresholds differ to permit automation.

Room create/join attempts are separately limited. Room codes hold 48 random bits, are hashed server-side, expire after 15 minutes and do not assert physical distance. Membership is capped at 50. Discoverability is opt-in; leaving or turning it off removes membership. Blocked users are filtered in either direction.

## Retention and deletion

| Data                              | Lifetime / deletion                                                                            |
| --------------------------------- | ---------------------------------------------------------------------------------------------- |
| Message ciphertext and receipts   | Unavailable after 30 days; minute-based maintenance removes expired rows and cascaded receipts |
| Notifications                     | 30 days, removed by maintenance                                                                |
| Rooms and membership              | 15 minutes; expired results filtered and maintenance deletes them                              |
| Sessions/tokens/throttle rows     | Until expiry, then maintenance deletion                                                        |
| Invitations and permanent blocks  | Until account deletion or explicit unblock (historical invitation records remain)              |
| Public identity history           | Retained for account lifetime; only one active key                                             |
| Local vault and messages          | Encrypted in IndexedDB until explicit deletion or browser storage clearing                     |
| Operational logs/provider backups | Operator-configured retention; outside application row-deletion guarantees                     |

Local message deletion leaves a persistent ID marker to prevent server history from silently restoring it. Conversation deletion clears local history and hides the conversation on that browser. Restoring the conversation list does not restore cleared messages. A new browser has a different local store and cannot recover the old private key automatically. Account deletion requires username/password confirmation, removes server account/conversations, revokes sessions, and clears this browser's data. Other participants' local copies are not remotely erased.

## Future native and backup work

`packages/discovery/src` defines a transport-neutral discovery interface and a working room-code adapter. A future native app can implement BLE/Wi-Fi discovery under explicit platform permissions and retain the same invitation/verification authorization boundary. No distance estimates should be displayed until supported and validated on that platform.

A future backup feature should create a versioned, authenticated encrypted package with explicit opt-in, separate recovery credentials, documented deletion and restore semantics, key-change warnings and an independent review. It must not upload private keys or plaintext by default. No backup/export feature is currently exposed, preserving the no-file-access requirement.
