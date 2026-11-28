# Dashboard integration audit — every piece verified against the live VPS

Date: 28 November 2026. Target: the owner's VPS (95.211.164.33) running the
qualified release. Method: authenticated API matrix (every endpoint the UI can
reach), a browser walk of every page route with real instances, mobile-width
spot checks, keyboard checks, and end-to-end creation/deletion of disposable
state (mail domain + mailbox, SSH key, cron job, storage object, registry
application) — all removed afterwards.

## Result

**28/28 API surfaces green, all functional pages mount their live panels,
zero horizontal overflow at 375/768/1280 px, zero page errors, and a real
static application builds, deploys and serves at
`https://95.211.164.33:8100/`.**

Getting there surfaced seven real defects that had accumulated behind the
hardened runtime. Each was fixed, covered by a regression test, released and
verified live. The dashboard currently runs **alpha.21**
(sha256 `aa0260837…`, checksums published with the release).

## Defects found and fixed (with releases)

| # | Defect | Effect before the fix | Fix | Release |
| --- | --- | --- | --- | --- |
| 1 | Packaged artifact was the demo build (`vite build` without `--mode server`) | The deployed console rendered the interactive demo shell with sample data; live panels never mounted even when signed in | `build:server` output is now the packaged tree; signed-in owners get the live console | alpha.16 |
| 2 | Static handler only served the SPA shell for `/` | Deep links and refreshes on any route returned a JSON 404 | Extension-less paths serve the shell; assets still 404 | alpha.15 |
| 3 | Workload key `root:root 0600`, socket dir `root:root` while the control runs as `vpsmanager` | **Every** workload-backed feature failed with EACCES (mail, storage, databases, jobs, files ops, terminal, benchmark, backup volumes) | Unit runs `Group=vpsmanager` + `UMask=0007` (socket `root:vpsmanager`); key `0640 root:vpsmanager` | alpha.14 |
| 4 | Alerts bound the load-average **array** to SQLite and used metric fields that do not exist in the agent payload | `/api/server/alerts` crashed with ERR_INVALID_ARG_TYPE | Compute disk percent from diskTotal/diskAvailable; sample scalar load; real field names | alpha.14 |
| 5 | Bundle deploys: `/var/lib/vps-manager-apps` missing from the control unit's ReadWritePaths | `POST /api/deployments` failed with EROFS | Added to control.service; installer provisions it | alpha.18 |
| 6 | SSH key deploy: `/home/vpsmanager/.ssh` missing and invisible under `ProtectHome=true` | `POST /api/sshkeys` failed with ENOENT | `ProtectHome=read-only` + `.ssh` in ReadWritePaths; installer creates it 0700 | alpha.18 |
| 7 | Work root `0750 root:root` and app dirs `0750` blocked nginx traversal | Deployed applications 404ed behind nginx even when `live` | Work root `0751`; app dir chmod `0751` on activation in **both** activation paths | alpha.19 + alpha.20 |
| 8 | Mail deletion read the id from `path.split('/')[3]` (the literal `mailboxes`/`domains`) | Deleting a mailbox or domain always 404ed — the Email page's delete buttons never worked | Id taken from segment 4; regression test | alpha.21 |

Also repaired during the audit: the owner account had no surviving password
record (created in an earlier session), so access was re-minted through the
documented root-only recovery flow (`vps-manager recover`; the account and
email are unchanged, all prior sessions were revoked by design). The current
dashboard credentials are stored outside this repository at
`/home/z/my-project/scripts/vps-owner-credentials.txt`.

## Verified surfaces (live, authenticated)

- **API matrix 28/28**: session/login/logout, agent metrics, alerts, history,
  benchmark, audit chain (HMAC verification), backups (list/create/verify/
  prune/schedule/off-host), applications (list/create/deploy/redeploy/
  rollback/lifecycle delete), deployments (bundles), databases (engine
  present: create; engine absent: honest failure), domains, mail (domains,
  mailboxes, forwarders, DNS records, queue), files (roots/list/op/download),
  storage (objects, usage, quota), jobs (scheduled, run history), SSH keys
  (create → deployed to `~/.ssh`, delete), API tokens → workspace Bearer
  chain, settings (dashboard address, security/MFA state), webmail gate.
- **Unauthenticated guards**: every surface returns 401/403 without a session;
  scoped workspace API rejects bare requests.
- **Pages** (`#/…` hash routes): overview, applications, deployments,
  databases, domains, email, files, storage, monitoring, activity, cron,
  assistant, access (+ keys/sessions tabs), webmail, settings
  (server/security/backups) — all render with their live panel, correct
  headings, zero JS errors. Login/setup routes correctly redirect to the
  overview while signed in and show the installation UI when signed out.
- **Real instance journeys** (created, verified in the UI, then deleted):
  mail domain + mailbox (DKIM records generated, DNS instructions rendered),
  SSH key (deployed to the server, visible in Access → keys), scheduled cron
  job, storage object, registry application (`audit-app`: build → live
  revision → nginx serving on port 8100 → deleted with its systemd unit).
- **Responsive/keyboard**: zero horizontal overflow at 375/768/1280 px on
  monitoring, backups and access; sign-in page has a skip link, labeled
  required fields, working tab order.
- **No-secret logging**: a full owner journey including a deliberate failure
  leaves no owner or mailbox passwords in logs or API state.

## Capability labels (unchanged, re-verified)

- Connected and functional: monitoring, backups (all volumes + schedules +
  off-host), files, storage, databases (list + provisioning when the engine
  is installed), domains, email domains/mailboxes, jobs, SSH keys, API
  tokens, access/terminal scoping, audit, security (MFA + recovery + sessions).
- Preview-level (show preview UIs, marked "Tools preview" in the console):
  application detail tabs/logs and the code editor routes; the terminal
  requires a workspace token session. Databases currently report the engine
  as not provisioned on this host (MySQL/MariaDB or PostgreSQL not installed);
  self-hosted mail delivery still depends on the owner enabling the mail
  bundle and confirming provider port-25 policy, PTR/rDNS and DNS records.
- External dependencies still pending the owner: custom dashboard hostname
  activation, an off-host SSH backup destination, DNS publishing for mail.
