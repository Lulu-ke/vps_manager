# Foundation batch — next-agent checklist

Updated 28 November 2026. Start with `HANDOFF.md` and `docs/SERVER_SETUP.md`.

## Verified baseline

- [x] SvelteKit interface and original prototype retained.
- [x] Alpha.3 installed on Ubuntu 26.04.1 x86_64; IP HTTPS certificate obtained (user output).
- [x] Administrator created, IP selected, homepage reached (user confirmation).
- [x] Setup/authentication, session rotation, origin/CSRF, vault and agent protocol automated tests pass at alpha.3.
- [x] Installation runbook and handoff committed in `256db28`.
- [x] Alpha.4 released with the operator health command and the automated restart-persistence test.
- [x] Alpha.8 released with the visible account sign-out, encrypted backup/verify/restore and static application deployment (`/apps/`).

## 1. Verification

- [x] Reopen the control service/database and prove owner/session persistence in an automated restart test. (`tests/server/persistence.test.mjs`: onboarding through the real API, service stop, reopen over the same data directory, owner session/`ready`/vault secret survive; fresh sign-in works, forged cookie rejected.)
- [x] Provide an operator health/renewal-check command that reports no credentials. (`vps-manager health` in alpha.4 prints counts, dates and booleans only; tests assert key/vault/identity material never appears.) Exercised on the host after the alpha.4 upgrade: `release 0.1.0-alpha.4`, both sockets present, agent authenticated, owner/`ready` intact, certificate 7 days remaining, timer `enabled`/`active`, zero warnings, exit 0.
- [x] Confirm service-restart persistence on the VPS (2026-11-28): `systemctl restart` of control and agent services; owner, owner session, `ready` and audit rows identical before/after; `/api/setup/status` returned `ready`; journal shows clean stop/start. The owner separately confirmed sign-out/sign-in in their browser on 28 November 2026.
- [x] Confirm authenticated agent response and renewal timer on the VPS (2026-11-28): the release's own `agentStatus` call against the installed socket returned live metrics with the installed key; a wrong-key control was rejected; `vps-manager-renew.timer` armed with 4-hour cadence.
- [x] Rehearse certificate renewal on the VPS (2026-11-28): `certbot renew --dry-run` completed against the staging CA with "no renewal failures". This was a dry-run only; the actual unattended renewal stays unobserved until due (certificate expiry 2026-12-05).

Earlier SSH-capable workspace checks are recorded above. The current environment again has authorized SSH access (host fingerprint re-verified before authentication on 28 November 2026) and used it to install alpha.9. Never request the administrator password for diagnostics or route through another runner to bypass restrictions.

## 2. Backups and restore

- [x] Consistent SQLite snapshot with the matching vault key and instance configuration. (`server/backup.mjs`: `VACUUM INTO` from a read-only connection; committed WAL content is included; `tests/server/backup.test.mjs` proves a secret written through an open store survives the roundtrip.)
- [x] Encrypt backup packages and reject tampered/wrong-password input. (AES-256-GCM, scrypt-derived key, AAD-bound header; wrong passphrase and a flipped byte both fail closed.)
- [x] Restore into an isolated directory and test owner, settings and vault contents. (Restore refuses the live directory and non-empty targets, verifies `quick_check`, owner and vault roundtrip.)
- [x] Operator create/verify/restore commands, with live state protected from accidental replacement. (`vps-manager backup create|verify|restore|activate`; activation preserves the previous live state as a timestamped sibling and fixes ownership.)
- [x] Backup/restore performed on the VPS; off-host copy confirmed by operator. (2026-11-28: `backup create` → `verify` → isolated `restore` all green on the host at alpha.8, wrong-passphrase control failed closed; the encrypted package and its passphrase were pulled off-host and the package re-verified from the off-host copy. Host artifacts cleaned; live state untouched — no activation was needed.)

## 3. Account recovery, optional MFA, dashboard domains

- [x] Root-authorized expiring, one-use recovery for the existing owner; restricted reset cookie; password reset revokes all sessions and returns to sign-in. (`vps-manager recover`; server and native real-API tests.) Implemented for alpha.9; host installation pending.
- [x] Optional TOTP enrollment/confirmation, local QR/manual setup, encrypted seed, replay protection and digest-only one-use recovery codes. RFC 6238 vectors, expiry/replay/concurrency and persistence/migration tests pass.
- [x] Restricted password-verified session, second-factor sign-in, current-password/fresh-factor disable/regeneration and session rotation. Native UI through the actual API tested; MFA stays disabled until the owner enrolls.
- [x] Restored activation invalidates old sessions, claims, recovery grants and pending enrollment; retains enrolled MFA. CLI refuses activation while control is active/unknown. Previous live state is preserved.
- [x] Install alpha.9 on the VPS and observe live Monitoring and Security. Do not reset the real owner or auto-enable MFA. (2026-11-28: installed via the pinned v0.1.0-alpha.9 bootstrap after a verified pre-upgrade backup; `vps-manager health` reports release alpha.9, authenticated agent (`server.status`), owner/`ready` intact, the pre-existing owner session survived, zero warnings. MFA endpoints are POST-only and auth-gated (401 unauthenticated); MFA stays off. Browser/device review of Monitoring and Security remains owner-side.)
- [ ] Custom-domain validation/activation while retaining IP access and host-only sessions.
- [ ] Actual hostname/DNS supplied by the user and domain HTTPS verified.

Reserved dashboard hostname: `server.billucsolutions.co.ke`. Owner instruction: keep server-IP access active; they want to configure the hostname manually while observing. Do not activate DNS/HTTPS or switch the dashboard origin automatically.

## 4. Real monitoring and first deployment

- [x] Real CPU/memory/disk/uptime data from the authenticated agent. (Confirmed from the host through the release's own protocol code; alpha.9 adds the page and measured CPU-time deltas.)
- [x] Live monitoring-page component with loading/error/stale states, five-second polling, bounded real history and cleanup; measured CPU deltas, available-memory reporting and fixed-unit service state (`metrics.test.mjs`, native Svelte monitoring tests). Packaged in alpha.9, not observed on the VPS yet.
- [x] First actual deployment path implemented: validated static bundles via the Deployments panel or `vps-manager app deploy`, nginx-served at `/apps/<slug>/` with atomic release swaps and history. (`tests/server/apps.test.mjs` + live harness deployment through the real API.)
- [x] Updated immutable release installed; first application live. (2026-11-28: v0.1.0-alpha.8 installed; `first-app` deployed by CLI and served over HTTPS — root page and nested CSS verified, no-slash URL redirects; live measurements confirmed via the agent check.)

## Five-run completion plan

`FIVE_RUN_DELIVERY_PLAN.md` is the owner-requested plan for the remaining platform. Monitoring and recovery/optional MFA are implemented/tested for alpha.9; alpha.9 was installed and verified on the VPS on 2026-11-28 (see section 3). Do not redo the completed alpha.8 backup and first-app work.

### Run 1 progress (2026-11-28, commits 3c86c87…current)

- [x] Workload engine core (`c257195`): constrained privileged workload agent (separate HMAC key, local socket, fixed operations, argument arrays, no shell from requests), durable SQLite registry (applications/revisions/builds/encrypted env/volumes), serialized durable build queue, argument-array recipes for static/node/next/python with directory detection, per-app HTTPS origins on dedicated ports (8100+) with Cookie/Authorization stripping at the proxy so app origins cannot reach the owner's dashboard session. Real-process tests: static origin config, node build→health→served bytes with env flow, failed build keeps the prior release live, redeploy/rollback restores prior release bytes.
- [x] Live Applications UI + ZIP/folder sources (`1e85638`): registry-driven panel (deploy by ZIP via the prototype's own reader or project folder, framework select, encrypted env, volumes, lifecycle, rollback, redacted build logs); parity harness deploys a real Node.js bundle from the live UI through the API and workload and asserts served bytes on the app port; python recipe covered by a real process test.
- [x] GitHub integration code (`github.test.mjs` slice): encrypted at-rest tokens, per-app webhook secrets (shown once), HMAC SHA-256 signature verification, event/branch filtering, delivery dedupe, auto-deploy queue entry, workload `build.github` (fetch → real tar extraction → detect → build → health → atomic promote). **The integration test is marked skip: it is red at the initial fixture wait and must be diagnosed before Run 1 closes.**
- [ ] Remaining Run 1 scope: fix and un-skip the GitHub test; File manager real server operations; MySQL/PostgreSQL provisioning + phpMyAdmin/pgAdmin; application domains/HTTPS; installer workload service unit + key + work directory; release alpha.10; full acceptance matrix (failed health check, duplicate webhook, extraction attack, secret redaction, rollback persistence, grant denials); live DNS/HTTPS verification needs an owner-supplied application hostname (external prerequisite, record as pending).

## Checkpoint discipline

Commit tested slices and update this file before moving to the next one. Record exact tests and commits, pending host checks, blockers and the next command. Keep secrets, claims, session cookies and private backup contents out of source and output. Never reset the installed owner to rerun onboarding.

## Alpha.9 validation checkpoint

- [x] `npm test`: reference/credential/native Svelte/API tests and 31 server tests pass.
- [x] `npm run check`: zero errors and warnings.
- [x] Alpha.9 host validation: verified pre-upgrade backup, pinned-bootstrap install, owner/session/agent persistence, control+agent restart persistence, staging renewal dry-run ("all simulated renewals succeeded"), armed 4-hour timer, first-app still served. (2026-11-28)
- [ ] Full browser/device layout, fresh-host install, host reboot and 1 GB workload benchmark remain separate checks.
