# Haven architecture

React/Vite/Tailwind renders the application. Browser-only libsodium encryption and IndexedDB keep private keys and message contents on the device. Express, Socket.IO, Prisma and PostgreSQL handle accounts, authorization, invitations, blocks, ciphertext delivery and notifications. Production defaults to one HTTPS origin with Express serving the built frontend.

The initial scope approved by the user is manually shared room-code discovery, one active messaging identity per account, and verified libsodium authenticated encryption without forward secrecy. A room never proves proximity. Device identity replacement requires peer reverification; account passwords cannot recover encrypted history.

The PostgreSQL database is the authorization authority. Frontend state and socket room membership are not authorization. Account-pair operations use transactional locking; permanent directional block records do not expire. A recipient's unblock leaves previous invitations historical.

Security boundaries: private keys and vault passphrases never leave the browser. The service sees account information, relationship and delivery metadata, public keys and ciphertext. An unlocked/compromised client, malicious browser extension, or compromised frontend delivery can expose plaintext. There is no claim of protection from these endpoint threats.

Account access uses a unique username and password, with no email verification or recovery. SMTP is not used by the application. Production requires an HTTPS origin. Integration tests apply production SQL migrations to disposable PGlite by default; CI uses native PostgreSQL through `TEST_DATABASE_URL`.

## Components and boundaries

```mermaid
flowchart LR
    A[Browser A: unlocked vault in memory] -->|ciphertext envelopes| S[Express REST and Socket.IO]
    B[Browser B: unlocked vault in memory] -->|ciphertext envelopes| S
    A <-->|optional verified encrypted DataChannel| B
    S -->|accounts, public keys, metadata, ciphertext| D[(PostgreSQL)]
    A --> LA[(Encrypted IndexedDB A)]
    B --> LB[(Encrypted IndexedDB B)]
```

The frontend, API and sockets share one origin. SameSite cookies and exact-origin CSRF checks protect mutations. Plaintext exists only in unlocked client memory. Optional WebRTC is an additional encrypted delivery path; REST persistence and authorization happen first. Peers never gain access to unrelated conversations through signalling.

The normalized schema separates users, login sessions, auth tokens, public identity versions, invitations, directional blocks, two-member conversations, ciphertext messages, receipts, content-free notifications, preferences, room membership, throttles and an event outbox. PostgreSQL constraints and transactions enforce the relationship model. Application-facing queries select public profile fields explicitly.

## Browser discovery decision

Web Bluetooth targets interaction with BLE peripherals and has limited browser availability, so Haven does not use it as a browser-to-browser discovery system. See [MDN Web Bluetooth](https://developer.mozilla.org/en-US/docs/Web/API/Web_Bluetooth_API). Shared room codes require no hardware permissions and make no distance claim. A malicious or remote person who obtains a code can join until it expires; invitation consent and identity comparison still apply.

[RTCDataChannel](https://developer.mozilla.org/en-US/docs/Web/API/RTCDataChannel) supports arbitrary peer-to-peer data. Haven negotiates it through authenticated, membership-checked Socket.IO signalling and uses only data channels, without media acquisition APIs. Both participants must enable it. Network conditions can still force relay delivery; TURN is optional operator infrastructure, not a proximity measurement.

## Scaling and recovery

This initial release supports one application instance. PostgreSQL stores durable authorization state and ciphertext; clients refetch history after reconnection. Socket.IO manages heartbeat/reconnection and transient account presence. Scaling requires a shared socket adapter, distributed IP limits and coordinated event consumers before enabling multiple instances. Keep database pool budgets and Argon2 memory costs in capacity planning. No scale/load benchmark or external security audit is claimed.

Runtime maintenance removes expired ciphertext and metadata every minute. Render uses `/ready` for database-aware health checks. Application rollback must respect deployed schema compatibility; database backup and restoration are operator responsibilities. See [deployment](DEPLOYMENT.md) and [operations](OPERATIONS.md).
