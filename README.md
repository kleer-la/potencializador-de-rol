# Potencializador de rol

System to diagnose and develop the capabilities of people in a role. The conceptual base is in
[docs/Potencializador de rol — Base conceptual del sistema.md](docs/Potencializador%20de%20rol%20—%20Base%20conceptual%20del%20sistema.md).

## Run with Docker

Copy `.env.example` to `.env` at the repository root and fill it in (`cp .env.example .env`). The variables:

| Variable | Required | Default | Purpose |
| --- | --- | --- | --- |
| `POSTGRES_PASSWORD` | yes | — | Password of the database owner, used only by migrations. Avoid characters that need URL encoding. |
| `APP_DB_PASSWORD` | yes | — | Password of `potencializador_app`, the restricted role the API connects as. Same character rule. |
| `POSTGRES_USER` | no | `potencializador` | Database user. |
| `POSTGRES_DB` | no | `potencializador` | Database name. |
| `WEB_PORT` | no | `8080` | Host port of the web application. |
| `PUBLIC_URL` | no | `http://localhost:8080` | Address the browser uses. Sign-in callbacks are built from it; with `https` the cookies are marked `Secure`. |
| `SESSION_TTL_HOURS` | no | `12` | Lifetime of a session. |
| `SUPER_ADMIN_EMAILS` | no | — | Comma-separated emails of the mentoring firm's people. Each is created as super administrator on start if no person has that email. |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | no | — | Enable sign-in with Google. Set both or neither. |
| `MICROSOFT_CLIENT_ID`, `MICROSOFT_CLIENT_SECRET` | no | — | Enable sign-in with Microsoft. Set both or neither. |
| `MICROSOFT_TENANT` | no | `common` | `common`, `organizations`, or one tenant id. |

```sh
docker compose up --build
```

Open `http://localhost:8080`. The API is served under `/api` by the same port; `GET /api/health`
answers `{"status":"ok"}` when the API reaches the database.

### Backups

`scripts/backup-db.sh` dumps the database of the running stack into
`~/backups/potencializador/potencializador_<timestamp>.sql.gz` and deletes dumps older than 30 days.
`POTENCIALIZADOR_BACKUP_DIR` and `POTENCIALIZADOR_BACKUP_RETENTION_DAYS` override both. The script
fails without writing a file when the `db` service is not running or the dump is incomplete.

To run it every day, schedule it with cron or a systemd user timer, for example:

```ini
# ~/.config/systemd/user/potencializador-db-backup.service
[Service]
Type=oneshot
ExecStart="/path/to/repo/scripts/backup-db.sh"

# ~/.config/systemd/user/potencializador-db-backup.timer
[Timer]
OnCalendar=*-*-* 03:00:00
Persistent=true

[Install]
WantedBy=timers.target
```

```sh
systemctl --user enable --now potencializador-db-backup.timer
```

To restore a dump over the database of the stack (the `potencializador_app` role must exist, which
the `migrate` service creates):

```sh
gunzip -c potencializador_<timestamp>.sql.gz \
  | docker compose exec -T db sh -c 'psql -v ON_ERROR_STOP=1 -U "$POSTGRES_USER" -d "$POSTGRES_DB"'
```

The `migrate` service applies pending migrations from `apps/api/migrations` before the API starts.
A migration that was applied is never edited: the runner stores a checksum and stops if a file
changed. Add a new file instead.

## Deploy

Production runs at `https://potencializador-de-rol.lab.kleer.la`, on the shared Kleer server
(`appuser@5.78.92.152`, with crm, fugazzeta, eventer and website17), from `~/potencializador`. The
files are in `deploy/`:

- `compose.yml` — migrate, api and web, with hard limits (api 256 MB / 0.5 CPU, web 64 MB / 0.25 CPU,
  migrate 256 MB / 0.5 CPU) so the application never takes resources from the others. No port is
  published: kamal-proxy, which serves every application of the server, terminates TLS and
  forwards to web. The database is `potencializador_production` in the shared `postgres` container;
  its owner `potencializador` is not superuser.
- `setup-server.sh` — first deploy only. Creates `~/potencializador/.env` with both database
  passwords generated on the server, the owner role and the database, and adds the database to the
  nightly backup (`~/backups/databases.conf`, local and S3). Running it again changes nothing.
- `deploy.sh` — deploys the committed `HEAD`. Builds both images on your machine (never on the
  server: a build there once took production down), pushes them to the local registry
  `127.0.0.1:5555` (the container `kamal-docker-registry`, which kamal also uses), and the server
  pulls them through an SSH reverse tunnel. Then it migrates, starts api and web, and points
  kamal-proxy at web, which waits for `/api/health` before sending traffic.

First deploy:

1. DNS: an `A` record `potencializador-de-rol.lab.kleer.la` → `5.78.92.152`. kamal-proxy gets the
   certificate from Let's Encrypt on the first request, so the name must resolve first.
2. `deploy/setup-server.sh`
3. On the server, fill in `~/potencializador/.env`: `SUPER_ADMIN_EMAILS` and at least one way to
   sign in (see "Sign-in"; the redirect URIs use the production address).
4. `deploy/deploy.sh`

Later deploys: `deploy/deploy.sh`. On the server, `cd ~/potencializador` and plain `docker compose`
works on the running release (`logs -f`, `ps`, `restart`). The last 3 releases stay on the server;
to go back to one, `TAG=<commit> docker compose up -d`, without migrating down. `DEPLOY_SERVER`
overrides the SSH destination of both scripts.

## Sign-in

People sign in with a Google or a Microsoft account, or with their email and a password. Access is
by invitation: a person signs in only if a person with that email already exists. On the first
sign-in the provider account is bound to the person, and later sign-ins use that binding, not the
email. With no provider and no mail configured the application starts, but nobody can sign in.

Register one application per provider and copy its client id and secret to `.env`:

| Provider | Where | Redirect URI |
| --- | --- | --- |
| Google | Google Cloud Console → APIs & Services → Credentials → OAuth client ID (Web application) | `<PUBLIC_URL>/api/auth/google/callback` |
| Microsoft | Microsoft Entra admin center → App registrations (Web platform) | `<PUBLIC_URL>/api/auth/microsoft/callback` |

Microsoft needs one more step. Entra does not verify the `email` claim, so the first sign-in is
accepted only when the token also carries `xms_edov` (email domain owner verified). In the app
registration, under Token configuration, add the optional ID token claims `email` and `xms_edov`.
Without them a Microsoft first sign-in is refused as not invited.

### Email and password

Offered only when mail is configured. Under "Crear contraseña" an invited person writes their email;
the system mails a link valid for 24 hours and for one use, and the person chooses the password on
the page that link opens (10 to 128 characters). Whoever asks for the link never chooses the
password, so knowing someone's email is not enough to take their account. Asking answers the same
for any email, so it does not reveal who was invited. Asking again replaces a pending link.

A person who forgot their password uses "Olvidé mi contraseña" the same way. The current password
keeps working until the link is used; choosing the new one clears the lockout and closes every other
session of that person. Five wrong passwords in a row lock sign-in with a password
for 15 minutes; the database counts each check before it runs, so parallel requests cannot exceed
that. Passwords are stored as scrypt hashes.

| Variable | Required | Default | Meaning |
| --- | --- | --- | --- |
| `SMTP_HOST` | with `SMTP_FROM` | — | SMTP server, for example `smtp-relay.gmail.com` |
| `SMTP_PORT` | no | `465` | 465 uses TLS from the start; any other port must offer STARTTLS |
| `SMTP_USER` | with `SMTP_PASSWORD` | — | Account that sends; leave empty for a relay that accepts the server by its address |
| `SMTP_PASSWORD` | with `SMTP_USER` | — | Its password; with Google, an app password |
| `SMTP_FROM` | with `SMTP_HOST` | — | Sender, for example `Potencializador de rol <no-reply@example.com>` |

The server greets the SMTP server (EHLO) with the host of `PUBLIC_URL`.

With Google Workspace there are two ways:

- **SMTP relay**, what Kleer's applications use: `smtp-relay.gmail.com`, port 587, no user or
  password. The server's public address must be allowed in the Admin console (Apps → Google
  Workspace → Gmail → Routing → SMTP relay service), and `SMTP_FROM` must be an address of the
  domain.
- **One account**: turn on 2-Step Verification for it, create an app password at
  <https://myaccount.google.com/apppasswords>, and use `smtp.gmail.com`, port 465, the account's
  address as `SMTP_USER` and the app password as `SMTP_PASSWORD`. `SMTP_FROM` must be that address
  or an alias the account may send as.

## Roles

- **Super administrator**: a person of the mentoring firm. Creates organizations and may administer
  any of them for support. The first ones come from `SUPER_ADMIN_EMAILS`.
- **Administrator** of an organization: invites its people and assigns their roles.
- **Map designer** of an organization: no administration rights; used from the next increment on.

An email belongs to one person in the whole system. Inviting an email that already belongs to
another organization is refused without saying where it belongs.

## Capability maps

A map designer builds the capability map of a role: a maturity scale, bonus rules, and dimensions
with their capabilities, each linked to tools and strategic objectives from the organization's
catalogs. A version moves from draft to published to archived.

- A **draft** accepts any change and can be discarded.
- A **published** version only grows: new dimensions and new capabilities. Any other change needs a
  new version, which starts as a draft copy (invariant 10). The database refuses those changes too.
- An **archived** version accepts nothing.

A map can be imported from a JSON file in the format `potencializador.capability-map/v1`; tools
and objectives are named, matched ignoring case, and added to the catalogs when missing.
`data/maps/product-owner.json` is the Product Owner map of the first client, ready to import.

## Isolation by organization

Every table holds data of one organization and is protected by PostgreSQL Row Level Security.
The API reaches data only through `withScope` (`apps/api/src/infrastructure/scoped-transaction.ts`),
which declares the acting person and organization for one transaction; a query outside it sees no
rows. A new table needs its policies in the same migration: the test suite fails if the API role
can reach a table without Row Level Security. Tests of invariant 11 are titled `INV-11`.

## Program reports in Claude Desktop

A read-only MCP server at `POST /api/mcp` lets Claude Desktop read program reports. It offers
two tools: `list_programs` and `get_program_report`. A program leader gets every participant of
the program. Any other panel member gets only the participants whose panel they are on. Reports
carry each participant's progress against their own baseline, the group's average percent, the
level distributions by dimension and by observable capability, and the current cycle with its
focuses and experiments. They never carry an absolute score (invariant 9).

To connect:

1. Sign in and open **Acceso para Claude**.
2. Create a token. The page shows it only once, inside the configuration below.
3. Paste that configuration in `claude_desktop_config.json`, then restart Claude Desktop.

The configuration needs Node.js on the computer, because `mcp-remote` bridges Claude Desktop to
the HTTP endpoint.

```json
{
  "mcpServers": {
    "potencializador": {
      "command": "npx",
      "args": ["-y", "mcp-remote", "https://<host>/api/mcp", "--header", "Authorization:${AUTH_HEADER}"],
      "env": { "AUTH_HEADER": "Bearer pdr_..." }
    }
  }
}
```

The database stores only the SHA-256 of a token (migration 0025). A token does not expire:
revoke it on the same page. A token authenticates only `/api/mcp`, never the rest of the API.

## Develop

Requires Node 22.18 or later (the API runs its TypeScript sources directly) and Docker.
`npm test` starts a throwaway PostgreSQL container, so the Docker daemon must be running.

```sh
npm install
npm test            # Vitest
npm run typecheck
npm run dev:api     # needs DATABASE_URL and PUBLIC_URL
npm run dev:web     # proxies /api to localhost:3000
```

## Layout

- `packages/domain` — domain rules, with no framework or database dependency.
- `data/maps` — capability maps ready to import.
- `apps/api` — Fastify API.
- `apps/web` — React application, served by nginx in Docker.
- `odd/tasks` — one feature document (specs, tasks, log) per increment, written before its code.
