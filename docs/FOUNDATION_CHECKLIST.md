# Foundation batch — next-agent checklist

Updated 28 November 2026. Start with `HANDOFF.md` and `docs/SERVER_SETUP.md`.

## Verified baseline

- [x] SvelteKit interface and original prototype retained.
- [x] Alpha.3 installed on Ubuntu 26.04.1 x86_64; IP HTTPS certificate obtained (user output).
- [x] Administrator created, IP selected, homepage reached (user confirmation).
- [x] Setup/authentication, session rotation, origin/CSRF, vault and agent protocol automated tests pass at alpha.3.
- [x] Installation runbook and handoff committed in `256db28`.

## 1. Verification

- [ ] Reopen the control service/database and prove owner/session persistence in an automated restart test.
- [ ] Provide an operator health/renewal-check command that reports no credentials.
- [ ] Confirm sign-out/sign-in and service-restart persistence on the VPS.
- [ ] Confirm authenticated agent response and renewal timer on the VPS.
- [ ] Rehearse certificate renewal on the VPS; distinguish dry-run from actual unattended renewal.

Direct workspace SSH still returns `Network is unreachable`. Host checks require the user's terminal; do not claim them from local tests. The administrator password is not supplied and must not be requested for logs.

## 2. Backups and restore

- [ ] Consistent SQLite snapshot with the matching vault key and instance configuration.
- [ ] Encrypt backup packages and reject tampered/wrong-password input.
- [ ] Restore into an isolated directory and test owner, settings and vault contents.
- [ ] Operator create/verify/restore commands, with live state protected from accidental replacement.
- [ ] Backup/restore performed on the VPS; off-host copy confirmed by operator.

## 3. Account recovery, optional MFA, dashboard domains

- [ ] Root-authorized, expiring recovery flow for the existing owner; revoke old sessions on reset.
- [ ] TOTP enrollment/confirmation, replay protection and one-use recovery codes.
- [ ] Optional MFA sign-in and authenticated disable/regeneration controls.
- [ ] Custom-domain validation/activation while retaining IP access and host-only sessions.
- [ ] Actual hostname/DNS supplied by the user and domain HTTPS verified.

No real dashboard hostname has been supplied yet. An asynchronous question was asked; keep IP access active meanwhile. Do not use example domains from prototype data.

## 4. Real monitoring

- [ ] Real CPU/memory/disk/uptime data from the authenticated agent.
- [ ] Live dashboard/monitoring component with loading/error states and no sample metric fallback.
- [ ] Integration/security tests and a successful production build.
- [ ] Updated immutable release installed; live measurements confirmed.

## Checkpoint discipline

Commit tested slices and update this file before moving to the next one. Record exact tests and commits, pending host checks, blockers and the next command. Keep secrets, claims, session cookies and private backup contents out of source and output. Never reset the installed owner to rerun onboarding.
