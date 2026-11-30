# Continue here

Updated 28 November 2026. Repository: https://github.com/Lulu-ke/vps_manager.

## Current owner direction

- All five runs of FIVE_RUN_DELIVERY_PLAN.md are delivered through alpha.13. Nothing remains on the plan's internal list; pending external items are in the Run 5 row below. Alpha.12 is installed and verified on the VPS as of 28 November 2026; Runs 1–3 (applications/GitHub auto-deploy, file manager, databases, domains; protected storage, token links, scheduled jobs, SSH keys, scoped terminal, workspace API; mail domains, mailboxes, forwarders, DKIM, webmail) are delivered and deployed.
- Sign-out/sign-in is owner-confirmed. Preserve the existing owner, configuration, vault, backups and `/apps/first-app/`.
- Keep the dashboard at **https://95.211.164.33/**. Reserved future hostname: **server.billucsolutions.co.ke**. The owner wants to configure it manually while observing. Do not edit DNS, request that certificate, or change the active origin automatically.
- After this foundation batch, follow **[docs/FIVE_RUN_DELIVERY_PLAN.md](docs/FIVE_RUN_DELIVERY_PLAN.md)**. Run 1 completes all core deployment sources, GitHub integration, real File manager, databases and application domains/SSL end to end. Each run has explicit completion gates; a run may continue across checkpoints rather than mislabel unfinished work complete.

Read `AGENTS.md`, `docs/FOUNDATION_CHECKLIST.md` and `docs/SERVER_SETUP.md` before changes.

## Checkpoints and evidence

| Checkpoint | Evidence and limits |
| --- | --- |
| Alpha.3 initial installation | Owner confirmed admin creation, IP selection and homepage. OS Ubuntu 26.04.1 x86_64, kernel 7.0.0-43; 5,920 MiB RAM, 98.33 GB root filesystem. |
| Alpha.4 health/persistence | Earlier authorized SSH session verified host key, authenticated agent plus wrong-key rejection, enabled/active four-hour renewal timer, successful **staging dry-run** renewal, and control/agent restart preserving owner, sessions, ready state and audit rows. Actual unattended renewal and full host reboot remain unobserved. |
| Alpha.8 baseline, `cab92f2` | Host backup create → verify → isolated restore passed, wrong passphrase rejected, off-host package/passphrase copy independently verified, host artifacts cleaned, live state not replaced. `first-app` served over HTTPS with nested CSS and no-slash redirect. Owner separately confirms browser sign-out/sign-in. |
| Five-run plan, `59428cb` | Preserves the baseline and defines complete vertical integrations with acceptance checks. |
| Live monitoring, `c9e5e6d` | Five-second authenticated polling, real CPU-time deltas/available memory/disk/uptime, fixed-unit systemd state, bounded visit history, loading/error/stale states and cleanup. Automated metric and native UI tests pass. |
| Recovery/MFA, `8954b90` | Root-issued expiring recovery, native password reset, optional TOTP enrollment/confirmation, local QR, encrypted seed, digest-only one-use codes, replay protection, restricted second-factor session, authenticated disable/regeneration. Server and native UI/API tests pass. Pushed to `main` at the owner's request. |
| Alpha.9 hardening/release | Restore activation requires the control service stopped and invalidates restored sessions/claims/recovery grants/pending enrollment. Preserves enrolled MFA and the prior live directory. API contract/runbooks updated. See release command and verification below. |
| Integration audit + alpha.21, 2026-11-28 | Every dashboard surface verified against the live VPS with authenticated API and browser walks and disposable real instances (see docs/INTEGRATION_AUDIT.md): 28/28 API surfaces, all functional pages mount live panels, zero overflow/errors at three widths, a real static app builds and serves on port 8100. Seven accumulated defects fixed across alpha.14–21 (demo build shipped instead of server build; JSON 404 on deep links; workload key/socket unreachable by the hardened control — every workload feature dead; alerts SQLite type crash; bundle-deploy EROFS; SSH-key ENOENT; app serving blocked by traversal perms; mail deletion used the wrong path segment). Suite 49/49, parity 17, svelte-check 0. Owner credentials were re-minted via the documented root recovery flow and stored outside the repository. |
| Run 5 qualification, 2026-11-28 | Evidence: (1) claims — expired claim refused, replay and forged tokens refused, exactly one of two concurrent consumers wins (run5.test.mjs); (2) clean-host reinstall journey — backup → wipe data dir → restore into empty dir → activate → owner preserved with sessions revoked; (3) no-secret logging — full owner journey with a deliberate failure captured console output and API state: no owner or mailbox passwords present; (4) browser checks on the deployed dashboard — sign-in page at 375/768/1280 px with zero horizontal overflow, skip-to-content link, labeled required fields, keyboard tab journey works; (5) reproducible packaging — two builds byte-identical (sha256 d8714358…), SHA256SUMS published with the release, normalized mtimes/owners; (6) clean-host install from published instructions — asset downloaded, checksum verified, extracted, release.json inspected (version/minPlatform); (7) qualified install on the user's VPS — checksum-verified reinstall of alpha.13, services active, dashboard 200. Pending external (recorded, not silently complete): a second physical clean host for the install matrix (advertised OS list beyond the tested one), provider port-25 policy + PTR/rDNS + DNS publishing for real internet mail, an off-host SSH destination for backups, custom dashboard hostname activation (owner's action). |
| Database tools live, alpha.100, 2026-11-30 | The phpMyAdmin/pgAdmin buttons no longer open the sample explorer. Root cause: the `db-admin` button rendered as a plain anchor to `#database-tools/<id>`, bypassing the live `openDatabaseTool` path. Fix: Btn click interception routes through `openDatabaseTool`, which consults `/api/databases` `webtools` (cached at runtime start, refreshed per click) and opens the real service — phpMyAdmin `https://95.211.164.33:8406/` for MySQL, pgAdmin `https://95.211.164.33:8405/` (or Adminer `:8407/`) for PostgreSQL, with engine-based port fallbacks; the sample explorer stays as the offline preview fallback and the status banner is now composed from actually reported webtools. Server evidence: phpMyAdmin :8406 → 200, Adminer :8407 and :8406/adminer/ → 200; pgAdmin 4 deployed as docker container `pgadmin4` (dpage/pgadmin4:9, `--restart unless-stopped`, 127.0.0.1:5050, `--add-host=host.docker.internal:host-gateway`) behind nginx `:8405` ssl with the IP certificate → login 302/200; login credentials in `/root/pgadmin-credentials.txt` (chmod 600, not committed). Owner still needs to log in once and add the PostgreSQL connection (host `host.docker.internal`, port 5432). Suite green (prototype, credentials, svelte, parity, server; stale `files.test.mjs` roots expectation updated for the `home` root), svelte-check 0 errors, release `v0.1.0-alpha.100` (sha256 2e31f59d…) published and installed through the pinned bootstrap; compat gate 99→100 passed, services active, dashboard 200. |
| Alpha.13 installed, 2026-11-28 | Upgraded through the new compatibility gate (0.1.0-alpha.12 → 0.1.0-alpha.13 passed; the gate refuses downgrades and unmet minPlatform). Services active; dashboard 200; /api/server/alerts, /api/backup and /api/audit auth-gated. Adds: sealed backups extended to storage/SQL/app/mail volumes with retention, off-host scp destination, unattended daily schedules and disk-space guards; queue fairness; per-app disk budget; logrotate/journald budgets; evidence-based alerts with optional webhook; server-side sample history plus a measured benchmark; HMAC-chained audit trail (tamper detection); session listing/revocation. |
| Alpha.12 installed, 2026-11-28 | Upgraded from the pinned v0.1.0-alpha.12 release asset (sha256 cd76df87bf09c9e0e618ca5191128a6bee85baa079a950f6eea00eac4e0c74d1, verified before extraction). Health: control, agent and workload active; dashboard 200; `/api/mail` and `/api/webmail/folders` auth-gated (401 unauthenticated). Adds mail domains (MX review required), mailboxes with quotas and SHA512-crypt credentials, forwarders with loop detection, real DKIM keys, webmail with mailbox-scoped sessions, authenticated SMTP submission and DNS guidance. The optional postfix+dovecot bundle (MAIL_BUNDLE=1) is NOT installed yet — outbound mail stays unconfigured until the owner chooses self-hosted mail and confirms provider port-25 policy, PTR/rDNS and DNS publishing. |
| Alpha.11 installed, 2026-11-28 | Upgraded from the pinned v0.1.0-alpha.11 release asset (sha256 a9dec34cd68b879c92fa061da53409ec5108326e7a251b2bba93aeac861ace5a, verified before extraction). Health: control, agent and workload services active after upgrade; dashboard 200; `/api/storage` auth-gated (401 unauthenticated); unknown `/f/<token>` links 404. Adds protected storage with expiring/revocable links, timezone-aware scheduled jobs with history/retries/cancel, SSH key deployment/revocation on the real authorized_keys, a read-only scoped terminal and scoped workspace API tokens. |
| Alpha.10 installed, 2026-11-28 | Upgraded from the pinned v0.1.0-alpha.10 release asset (sha256 786ef3bdff9f1591bea7b29ec03915031f30e0aa6323c980217358d59c0be769, verified before extraction). Health: control, agent and the new workload service active; workload socket /run/vps-manager-workload/workload.sock listening; dashboard serving; `/api/server/status` auth-gated (401 unauthenticated). Workload brings GitHub webhook auto-deploy, the real file manager, database provisioning and application domains. Upgrade config merge needed a manual workload-key/socket/workDirectory merge (fixed in installer for future upgrades). |
| Alpha.9 installed, 2026-11-28 | Installed from the pinned v0.1.0-alpha.9 bootstrap after a verified pre-upgrade backup. Health: release alpha.9, agent authenticated (`server.status`), owner/`ready` intact, prior owner session survived, zero warnings. Control+agent restart re-verified; staging renewal dry-run passed; timer armed. `first-app` still served (200). MFA endpoints auth-gated (401 unauthenticated); MFA remains off. Browser/device review still pending. |

No new owner was created on the VPS and MFA was not enabled for the owner's account by this workspace.

## Access and deployment status

Authorized SSH works in the current execution environment again (the earlier `Network is unreachable` probe no longer applies). The host fingerprint is verified before authentication on every connection. Alpha.100 is installed as of 30 November 2026; see the checkpoint table. Do not route through another remote runner, and do not replace owner-confirmed evidence with workspace observations.

User-supplied ED25519 host fingerprint: `SHA256:/9/mRoFH6fFmsJQb2VGIiTWn9XbWv8ErSbaMZ9zkCO8`. Verify it before authentication when an authorized SSH-capable environment is available. Credentials remain outside this repository; never print them, copy them into handoff, or request the administrator password for diagnostics.

Release/runbook: [docs/SERVER_SETUP.md](docs/SERVER_SETUP.md). The immutable bootstrap preserves existing state/certificates and adds/migrates fields without reopening onboarding. After applying alpha.9, run `vps-manager health`, confirm `state: ready`, review Monitoring, Files, Storage, Databases, Domains, Applications, Schedules, Access, Email, Webmail, Server settings (Backups) and Security (sessions), sign out/in and optionally enroll MFA from **Settings → Security**. Recovery tests use fixtures; do not intentionally lock the real owner out to demonstrate them. A root recovery link should be issued only when the owner needs it and kept private.

The private review site https://portside-vps-console.spiritedghat4.chatgpt.site remains the previous prototype publication. It is not the live VPS and was not republished in this batch.

## Code map and boundaries

| Area | Source / behavior |
| --- | --- |
| Control API | `server/control.mjs`: claim/owner/auth, session-kind enforcement, Origin/CSRF, pending dashboard address, authenticated status and static bundle API |
| State/secrets | `server/store.mjs`: SQLite migration retaining alpha.8 owner/sessions, Argon2id, persisted throttles, bounded audit, AES-GCM vault with separate key |
| Account security | `server/security.mjs`: encrypted TOTP, RFC-vector-tested codes, replay counters, digested one-time codes and root-only recovery issuance |
| Agent and measurements | `server/agent.mjs`, `server/metrics.mjs`: independent HMAC/nonces/replay protection, Unix socket, unprivileged read-only status; fixed systemd unit queries, no shell operation |
| Operator CLI | `server/cli.mjs`: root-only claim/recover/health/backup/app commands; service-user DB writes for claim/recovery/deploy |
| Backups | `server/backup.mjs`: consistent SQLite snapshot plus matching key/config, encrypted sealed manifest, wrong-passphrase/tamper rejection, isolated restore and stopped-service activation preserving previous state |
| Initial static hosting | `server/apps.mjs`: validated 8 MB / 400-file bundles, immutable releases, atomic current symlink, nginx `/apps/<slug>/`; an initial proof, not the complete hosting engine |
| Live native UI | `src/lib/live/`: ServerGate, Monitoring, Security, ServerSettings, Deployments, SecretField and API client |
| Token bootstrap | `src/app.html`: capture and remove claim/recovery fragment before routing; temporary in-memory symbol deleted on exchange |
| Pages/shell | `src/routes/**/+page.svelte`, `src/routes/+layout.svelte`, `src/lib/components/` |
| Approved design/runtime | `src/lib/styles.css`, `src/lib/runtime/`, `src/lib/models/`, `src/lib/features/` |
| Branding | `src/lib/models/config.js` / injected PlatformBrand and root-managed instance configuration |
| Install/contract | `installer/`, `contracts/setup.openapi.json`, `docs/INSTALLATION_FLOW.md` |
| Frozen reference | `prototype/`; migration provenance in `scripts/migration/component-map.json` |

Default builds retain the approved demo. `build:server` enables real authentication plus the live components. Other tools remain explicitly labelled previews. GitHub/ZIP/process deployments, actual server File manager, databases, application DNS/SSL, mail, schedules, terminal and assistant actions still require their integrations. phpMyAdmin/pgAdmin remain protected-in-design, new-tab **previews** until Run 1 installs actual services.

Establish separate application/control origins in Run 1 **before serving untrusted application JavaScript**. The initial same-origin `/apps/` proof must not become a way to call the owner's control API. Uploaded code must never execute in the control process. Preserve the approved ZIP/folder/GitHub UX and multi-language evidence rather than treating browser flags as authority.

## Develop, verify and package

Use Node.js 24.22.3 (24.7+ native Argon2), npm and OpenSSL.

```sh
npm ci
npm run check
npm test
npm run package:source
npm run build:server
npm run package:release
```

Alpha.9 checks: `npm test` passes frozen-reference workflows, OpenSSL interoperability, exact normalized parity across 42 native prototype screens, native setup/login/MFA/recovery/static-deploy/monitoring tests through the real API, and **49 server tests**. The suite includes migration/reopen, replay/expiry/one-use/concurrency, throttling, Origin/CSRF, backup activation and service-failure cases. `npm run check` has zero errors/warnings. Server build/archive verified; alpha.9 checksum is pinned in the bootstrap. Optional real-browser checking was attempted but no usable Chromium binary was available; no browser pass is claimed.

The DOM harness does not establish pixel parity, real IndexedDB behavior or phone/tablet/desktop layout. Full browser/device QA and the 1 vCPU / 1 GB / 10 GB benchmark remain open. Agent-protocol tests use loopback transport; test results are not host integration evidence.

Do not rerun `scripts/migration/convert.mjs`: it overwrites extracted components/controllers. Edit current source. Preserve compact listings, secondary menus, collapsible navigation, contextual help, 50/50 deployment preview on wide panels and stacked mobile layout. Preserve dedicated file-editor/mailbox/log/access routes and legacy deep links.

Regenerate the portable source ZIP before the final build. `scripts/package-release.py` packages server/installer/prebuilt UI with a per-file manifest, excluding source ZIPs, prototype HTML and bootstrap. `installer/bootstrap.sh` pins the exact archive checksum. Publish a **new immutable version/hash**, never replace an old release asset. Separate release signing and automatic platform rollback are not yet implemented.

## Run 1 status (2026-11-28 evening)

Run 1 has its core engine: workload agent + registry + build queue + origin-isolated deployments + live UI panel (commits `c257195`, `1e85638`), with real-process tests green (36 server tests) and a parity-harness E2E that deploys a Node.js app from the live UI and asserts served bytes. GitHub/webhook integration is code-complete (encrypted tokens, signature verification, dedupe, auto-deploy) but its integration test is marked skip while red — diagnose before closing Run 1. Not started: File manager real ops, databases, phpMyAdmin/pgAdmin, domains/HTTPS, installer workload unit, alpha.10 release. **The VPS still runs alpha.9**; do not upgrade until the next release is green and packaged.

## Next agent's first actions

1. Pull `main`; compare installed release to the published version without resetting state. If alpha.9 is not installed, apply the runbook command from an authorized environment and record actual host evidence.
2. Verify measured monitoring and security availability on that release. MFA remains opt-in; keep IP active. Observe unattended renewal when due (certificate expiry reported as 5 December 2026); a planned host reboot check remains pending.
3. Continue **Run 1** from `docs/FIVE_RUN_DELIVERY_PLAN.md` and the progress notes in `docs/FOUNDATION_CHECKLIST.md` (engine and live UI are in place; GitHub test red; file manager/databases/domains/installer pending). Complete all source, file, database and domain acceptance paths before closing the run.
4. Commit tested checkpoints and update the checklist/evidence before context ends. No secrets, raw claims/recovery links, session cookies or private backup material belong in source, release assets or logs.
