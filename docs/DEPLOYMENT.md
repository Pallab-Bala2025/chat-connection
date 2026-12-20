# Deploying Haven on Render

Status: free preview deployed and verified at [chat-connection](https://chat-connection.onrender.com) on 20 December 2026. Live commit: d7cbc5b. Database provisioning, HTTPS readiness, username registration/login, protected session cookies, origin rejection and disposable-account cleanup passed.

The requested Render service name is `chat-connection`, with database resource `chat-connection-db`. Render assigns the public URL during creation. The application uses its RENDER_EXTERNAL_URL by default, with an explicit APP_ORIGIN override for a custom domain. Source repository: https://github.com/Pallab-Bala2025/chat-connection (public at the user's request).

## Topology

`render.yaml` builds the React frontend into `dist/web` and the Node backend into `dist/server`. A single Render Web Service serves both at the same HTTPS origin. PostgreSQL 17 stores accounts and ciphertext. This is the supported frontend deployment configuration; a separate static site is unnecessary. Relative API URLs, strict cookies, CSP and WebSocket origins all use this same origin.

Keep exactly one application instance for this release. Socket.IO rooms/presence, IP request limits and event flushing are process-local. Horizontal scaling requires a shared Socket.IO adapter, distributed IP rate limiting and coordinated outbox consumers. Account throttle records already live in PostgreSQL. Do not simply increase `numInstances`.

The Blueprint selects the user-approved free preview plans in Singapore. The web service sleeps after 15 idle minutes and the free database expires after 30 days. This is a preview, not durable production hosting. Migrations run at startup because free services do not support the paid pre-deploy hook. Render's [Blueprint reference](https://render.com/docs/blueprint-spec) documents these fields and the paid-service migration hook. Its [WebSocket guide](https://render.com/docs/websocket) describes WSS on the service's HTTP port and reconnect behavior.

## Release gates

Complete these before opening the service to real users:

1. Run the GitHub Actions workflow against native PostgreSQL 17. Local tests passed using PGlite; native multi-connection testing was blocked by the Windows execution environment. GitHub Actions run 50608530486 passed against native PostgreSQL 17 on commit d7cbc5b, including browser checks, build, compiled smoke test and dependency audit.
2. Run TypeScript, all integration tests, browser tests, the production build and the dependency audit against the committed lockfile. Review any new advisories.
3. Validate username/password registration and login, including existing accounts and duplicate usernames. Password recovery is unavailable in this mode.
4. Validate HTTPS/WSS, cookies, CSP, refresh/reconnect, two-device messaging, rejection/unblock persistence and local vault recovery on the deployed origin. Test the browsers/devices you intend to support; this run uses Chromium.
5. If enabling TURN, verify short-lived credentials and connectivity across separate networks. Local Chromium peer-channel establishment has been tested; public TURN/NAT traversal has not.
6. Review the cryptographic limitations with users and obtain an independent security review before making high-assurance claims. This version does not implement a forward-secret messaging protocol.

## Create the deployment

1. Push this repository, excluding `.env`, `.local`, generated assets, caches and test data, to your own private or public Git repository. Enable the included CI workflow and require it before deployment.
2. In Render, create a Blueprint from that repository and select `render.yaml`. Review the resource names, region and free-preview limits. The database has external connections disabled (`ipAllowList: []`); the application uses its internal connection string.
3. For the default Render URL, no APP_ORIGIN setting is needed: the server validates and uses RENDER_EXTERNAL_URL. For a custom domain, set APP_ORIGIN to the exact HTTPS origin without a trailing slash and configure that domain in Render.
4. The Blueprint generates `AUTH_SECRET`. No SMTP credentials are required. No production secret belongs in Git or frontend build variables.
5. Build and start the service; the start command applies migrations before listening. `/ready` must return `{"status":"ready"}`; `/health` only confirms process health. Render terminates TLS; `TRUST_PROXY=1` assumes its single trusted proxy hop. Reassess this if adding another proxy.
6. Verify the release gates above on the final origin. Successful local tests or a successful build are not evidence of a successful live deployment.

## Environment

| Variable                  | Production value / purpose                                                            |
| ------------------------- | ------------------------------------------------------------------------------------- |
| `NODE_ENV`                | `production`; enforces HTTPS origin and Secure cookies                                |
| `NODE_VERSION`            | `24.22.3` in the supplied Blueprint                                                   |
| `PORT`                    | Render-provided service port; app default is 3001                                     |
| `APP_ORIGIN`              | Exact public HTTPS origin; used for CORS and socket/CSRF origin checks                |
| `DATABASE_URL`            | Render internal PostgreSQL connection string; secret                                  |
| `DB_POOL_SIZE`            | 10; maximum 30; budget across all processes                                           |
| `AUTH_SECRET`             | Independent random secret, minimum 32 characters; generated by Blueprint              |
| `TRUST_PROXY`             | 1 behind the Render edge; 0 for direct local requests                                 |
| `TURN_URL`, `TURN_SECRET` | Optional pair; TURN URI and shared REST credential secret; leave both unset if unused |

The server validates required settings before listening. Configuration errors fail startup. Never disable TLS certificate verification for database connections. External PostgreSQL connections should use provider-required TLS and trusted CA validation.

## Database permissions and migrations

The Blueprint starts with a dedicated database and database owner. For least privilege, create a separate application role with `CONNECT`, schema `USAGE`, and `SELECT/INSERT/UPDATE/DELETE` on application tables, without DDL, superuser or role-creation rights. Set that role's connection string as runtime `DATABASE_URL`. Run migrations using the owner through a separately controlled release environment; do not expose owner credentials to normal application processes. Move migrations into a separately controlled release step when separating roles. Reapply default privileges for future tables.

Migrations are ordered in `prisma/migrations`. `pnpm db:migrate` invokes `prisma migrate deploy`; it does not reset data. Review migrations and take a provider backup before production changes. Roll back application code only when compatible with the current schema. Prefer a corrective forward migration to destructive schema rollback. Test restoration into a separate environment.

## Operations

Persist data only in PostgreSQL; the application filesystem is disposable. Never use PGlite/local-development mode in production. No local disk is needed for message storage.

Configure database backup retention, operational log retention and alerting explicitly. A suggested policy for application audit logs is 30 days, adjusted to your actual obligations and disclosed in your privacy notice. The application logs known security event types, account IDs and timestamps; no bodies, tokens, passwords, vaults or plaintext. Ensure reverse proxies do not log sensitive headers. Monitor `/ready`, restart rates, outbox backlog and the content-free `retention_retry` / `outbox_retry` error events.

Rotating `AUTH_SECRET` invalidates CSRF bindings on existing sessions. Delete all active session rows during an intentional credential-rotation window, restart the service and require sign-in. This does not rotate users' messaging identities. Compromised messaging identities require explicit user replacement and independent peer reverification.

Created Render Blueprint exs-dcjq9tafngtc73eo0j0g, web service srv-dcjqb0rncjis73arhmi0 and PostgreSQL dpg-dcjqa6jncjis73arf600-a in Singapore on the free plans. No TURN service is configured. The public repository deployment path was used because Render's existing Git deployment credential did not list repositories. For future source changes, verify a deployment occurs; use Manual Deploy or Blueprint Manual sync if no automatic deployment starts. Existing unrelated services and their credentials were not disconnected.
