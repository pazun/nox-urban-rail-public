# Local preview deployment

Node 22.13+, `npm ci && npm run build && npm start`. The preview binds to loopback at port 8897 by default, with its own local SQLite database in `var/`. Run `npm run admin:create` for an editor account. Use an isolated local test DB, never the live service's database.

Optional local container: `docker compose up -d --build`. It binds loopback, runs without root, and uses a separate Compose project and volume. Set a distinct test port with `NOX_PORT`. Do not push this preview image or deploy it over the private production service. Production shipping scripts and infrastructure details are not distributed.

`GET /api/health` gives the current seeded network count when ready. `npm run db:backup` creates a local backup. Stop the app before restoring with `npm run db:restore -- <file>`. The editor uses a sign-in cookie and CSRF checks; protect any internet-facing instance with HTTPS and the correct reverse-proxy settings.

Keep `NOX_TRUST_PROXY` off for direct local testing and configure it only for a trusted proxy setup. Use the editor account creation command rather than setting credentials in version-controlled files.
