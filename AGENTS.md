# Working on this console

Read `HANDOFF.md` first. This is the approved prototype converted to Svelte 5 / SvelteKit 2. Preserve its compact visual system and all existing workflows. The first setup/auth API, status agent and installer are implemented; the user confirmed successful alpha.3 installation, administrator creation, server-IP selection and arrival at the homepage on 28 November 2026. Agent status, renewal-timer state, staging dry-run renewal and service-restart persistence were confirmed from SSH the same day; the user confirmed sign-in works, and the visible profile sign-out revokes the real session (tested against the API). Alpha.8 adds encrypted operator backups and static application deployment under `/apps/`. Alpha.9 adds live monitoring, root-authorized recovery and optional MFA (implemented/tested; installation not yet observed from this environment). The actual unattended renewal remains open. Read `docs/FIVE_RUN_DELIVERY_PLAN.md`; the owner wants the remaining work completed in five runs with full core hosting in Run 1. Read `docs/SERVER_SETUP.md`.

## Run and verify

- Node.js 24+: `npm ci`, `npm run dev`, `npm run check`, `npm test`, `npm run build`.
- OpenSSL is required by the credential interoperability test. Tests keep private material in memory/anonymous pipes.
- `build/` is the static deployment output. `src/` is the current application; `prototype/` is the frozen approved reference. `dist/` is an older deployment snapshot, not the running entry.
- Regenerate the portable source ZIP with `npm run package:source` before the final build when changing source. See `HANDOFF.md`.
- Do not rerun `scripts/migration/convert.mjs` as a normal development/build step; it overwrites extracted native components/controllers. Edit current source directly. The component map records positional-prop provenance.
- Browser layout, native IndexedDB and rendering require real browser checks. The DOM harness does not prove responsive or pixel parity. Managed preview was unavailable at the last handoff.

## Product constraints

- Branding comes from `src/lib/models/config.js` / the injected `PlatformBrand` binding; stable storage IDs and existing file paths are separate identities.
- Preserve compact cards/listings, typography, secondary menus, contextual help and collapsible navigation.
- The deployment preview/details stay 50/50 on wide panels and stack on narrow panels.
- A selected mailbox has a focused settings view; the domain Email page owns the mailbox directory and delivery setup.
- Setup: claim → admin account → IP or custom dashboard domain → dashboard. MFA is optional in Security. Dashboard domain remains editable in Server settings.
- Preserve GitHub/ZIP/folder deployment, multi-language evidence, central runtime/deployment logs, protected file bytes/editor conflicts, database grants, DNS/SSL, schedules and domain email. The Deployments page hosts the live static-bundle panel; it renders only for an authenticated ready session so demo parity is unaffected.
- phpMyAdmin and pgAdmin open normal new-tab links with noopener/noreferrer, and the dashboard session carries over (SSO). Buttons open `/api/webtools/launch/phpmyadmin` (the control relays a sign-in as the vault-managed `vpsmanager_pma` MySQL admin) and `/api/webtools/launch/pgadmin` (nginx `auth_request` validates the dashboard session, then pgAdmin webserver auto-login with a shared secret takes over). Adminer keeps its own login. The sample explorer route stays as the offline preview fallback only.
- Preserve same-origin browser state and file storage. Keep legacy deep links working alongside canonical SvelteKit hash routes.

## Trust boundaries

- Browser flags, claims, account plans and demo API tokens are never production authentication.
- User logs confirm package/runtime installation, IP certificate issuance and enabled service units; the user confirmed a real administrator was created and IP onboarding reached the homepage. Preserve that owner/configuration and distinguish the remaining host checks from completed onboarding.
- Never commit credentials, raw claims, passwords, SSH private material or live environment values. SSH private exports are encrypted and held in memory only.
- Production browser operations call an authenticated control API. Privileged Docker/filesystem/SSH/terminal work belongs to an independently authenticated constrained agent. Static bundle deployment stays inside the control service's own sandbox (`/var/lib/vps-manager-apps`), validates paths, and never touches the private data directory.
- Follow `docs/INSTALLATION_FLOW.md`, `docs/SVELTE_MIGRATION.md` and `contracts/setup.openapi.json`; the initial setup/auth endpoints are implemented; individual future capabilities remain pending.
- Repository: `Lulu-ke/vps_manager`. Operator credentials were supplied outside this repository. Earlier authorized SSH sessions verified agent authentication, renewal-timer state, a staging dry-run renewal and service-restart persistence on the host (fingerprint checked before authentication; see `HANDOFF.md`). The current environment returns network-unreachable for direct SSH; retain earlier evidence and mark new host work pending. Record completed host checks in `HANDOFF.md`.

## Server slice

- `server/` holds the actual control API, SQLite/Argon2/session/vault logic, root-only claim CLI and status agent. `installer/` holds the dedicated-host installer/systemd units and certificate renewal.
- `npm test` includes real API and native form tests. `npm run build:server` enables the real auth gate; default builds preserve demo mode. `npm run package:release` requires the server build first.
- Preserve unverified custom-domain requests as pending. The owner reserved `server.billucsolutions.co.ke` but explicitly wants the IP kept active for manual setup. Never activate that hostname automatically. Distinguish implemented/tested features from installed host evidence: recovery/MFA and monitoring are alpha.9 code; alpha.8 static hosting is observed live; full deployments, databases, DNS and mail are still pending. Never use another remote runner to circumvent this workspace SSH restriction.
