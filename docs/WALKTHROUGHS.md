# Portside — Walkthroughs

## Walkthrough 1: your first application (zip upload)
1. Zip your project locally (`index.html` at the root for static sites).
2. Applications → Deploy → **Upload zip** → pick the file → Deploy.
3. Watch the build log; when health checks pass the app turns **live**.
4. Open `https://YOUR-SERVER-IP:810x`. Attach a domain later (Walkthrough 4).
5. Roll back any time from the application's deployment list.

## Walkthrough 2: deploy from GitHub
1. Applications → Deploy → **GitHub** → enter `owner/repo`, branch, and a personal-access token (needed for private repos).
2. After the first deploy, open the app → **Connect repository**. The console returns a webhook URL + one-time secret.
3. In GitHub: repo → Settings → Webhooks → add the URL (`https://YOUR-SERVER-IP/api/webhooks/github/<slug>`), JSON content type, the secret, `push` event.
4. Push a commit — the console verifies the signature and redeploys automatically.

## Walkthrough 3: edit files and deploy from the file manager
1. File manager → choose the app's root (or Storage).
2. **Upload files** (select several; zips land as files), then select the zip → **Extract archive**.
3. Click a file to open the editor — the language is auto-detected (or pick it). Edit, Find, Save.
4. Deploy from the file manager: place files in a directory, then create the application from those files — no upload needed.

## Walkthrough 4: custom domain + subdomain → app
1. Domains & DNS → **Add domain** → choose external DNS.
2. Publish the shown A/CNAME records at your registrar.
3. Attach a subdomain to an application; SSL provisions after DNS resolves.
4. Move the console itself to a hostname via Settings → Server settings → Dashboard address.

## Walkthrough 5: email with autoresponders
1. Ensure the mail bundle is installed on the server and your provider allows outbound port 25 (plus PTR/rDNS).
2. Email → **Add domain** → confirm MX review → publish the shown SPF/DKIM/DMARC records.
3. Create mailboxes (password shown once) → open **Webmail** to send/receive.
4. Per mailbox: **Autoresponder** → enable → subject + message. Anyone who writes gets one reply per sender per day.
5. Forwarders route `alias@domain` to any address; loops are detected and refused.

## Walkthrough 6: databases with remote access
1. Databases → Create → engine → name → optionally **Allow remote connections** (MySQL only).
2. Copy the one-time password. Connect remotely with any MySQL client (or Adminer/phpMyAdmin from the Admin tools tab).
3. Rotate passwords from the database row; delete drops database + user.

## Walkthrough 7: alerts to your inbox
1. Set up a mailbox (Walkthrough 5) or use any address your server can deliver to.
2. Settings → Server settings → **Email notifications** → enable → address → Save.
3. Alerts (disk ≥ 90%, failing services, stale backups) are emailed at most once per hour per rule, subject `[YourPlatformName] severity: rule`.

## Walkthrough 8: backups you can trust
1. Settings → Server settings → Backups → create an encrypted backup → **Verify**.
2. Add an off-host SSH destination and a schedule.
3. Practice a restore into a scratch directory — an untested backup is a hope, not a backup.
