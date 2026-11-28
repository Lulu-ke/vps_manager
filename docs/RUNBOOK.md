# Operator runbook — vps-manager

This runbook covers the routine operations an owner performs on the server.
Every command runs as root over SSH unless noted. The dashboard address,
claim flow and recovery are documented in `docs/SERVER_SETUP.md`.

## Backups

Create an encrypted backup (covers the control plane, stored files, SQL
dumps, application data and mail volumes):

```
sudo vps-manager backup create --output /var/backups/vps-manager/manual.vpsm --passphrase-file /root/backup-pass
```

Or in the dashboard: **Server settings → Backups**. The passphrase is shown
once at creation; it cannot be recovered. Verify a package before relying on
it (wrong passphrases and corrupted archives fail closed — GCM cannot
distinguish the two, so both refuse):

```
sudo vps-manager backup verify /var/backups/vps-manager/manual.vpsm --passphrase-file /root/backup-pass
```

Restore into a clean directory (never over the live one), inspect it, then
activate; activation revokes browser sessions by design:

```
sudo vps-manager backup restore /var/backups/vps-manager/manual.vpsm --into /tmp/restore-dir --passphrase-file /root/backup-pass
sudo vps-manager backup activate --from /tmp/restore-dir
```

Unattended daily backups: set the schedule in the Backups panel (hour, keep
count, passphrase stored encrypted with the vault key). Retention prunes the
oldest packages automatically. An off-host copy (your own SSH server) is
configured in the same panel; press **Test copy** after saving — the newest
package is pushed with `scp` and the key is staged at 0600 for that single
transfer.

## Upgrades

Download the pinned release via `installer/bootstrap.sh` (it verifies the
archive checksum before extracting). The installer's compatibility gate
refuses downgrades and releases whose `minPlatform` exceeds the installed
version; the previous release stays on disk untouched when a gate or install
step fails. Re-installing the same version is allowed for recovery.

Applications roll back per revision: **Applications → roll back** (the
previous release directory is kept and re-activated).

## Mail (optional self-hosted bundle)

Enable mail per domain in the **Email** panel. The dashboard never edits
your DNS: enabling requires you to confirm the existing MX records were
reviewed, then the panel lists the exact MX/SPF/DKIM/DMARC records to
publish. Deliverability also depends on the provider's port-25 policy,
PTR/rDNS for the IP and domain reputation — DNS records alone guarantee
nothing about inbox placement. Webmail sessions are scoped to a single
mailbox; the owner dashboard password never grants mailbox access.

## Alerts and capacity

The Monitoring panel shows evidence-based alerts (disk ≥ 90%, failed
services, no backup in three days) plus server-side sample history and a
measured benchmark (hashing throughput, concurrency rounds). Attach a
webhook notifier in the config to receive the same alert payloads; they
never contain secrets.

## Sessions and audit

**Security** lists every active owner session with revocation (the session
in use cannot revoke itself — sign out instead). The audit trail is an HMAC
hash chain; the **Audit** view reports verification and, if tampering is
detected, the first broken entry.

## Recovery

Lost password: `sudo vps-manager recover` (root-only) prints a 15-minute
recovery link. `--reset-mfa` additionally clears MFA after password
recovery. Both preserve the existing account.

## Logs

`logs.configure` (dashboard, Server settings → Backups section follows the
same workload call) writes a logrotate policy (weekly, 8 rotations,
compressed) and a journald `SystemMaxUse` budget.
