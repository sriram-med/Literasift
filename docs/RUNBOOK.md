# LiteraSift runbook (one page, for whoever is on call)

Everything below runs on the VPS as root (or with `sudo`). The service is `literasift`, the data is in `/var/lib/literasift`, the app is in `/opt/literasift`.

## 1. Is it healthy?

| Check | How |
|---|---|
| Service running | `systemctl status literasift` |
| Health URL | `curl -s http://127.0.0.1:8787/healthz` |
| Last log lines | `journalctl -u literasift -n 50 --no-pager` |
| Pulling is ticking | In the app: **Settings → Go-live check**, line "Automatic pull is running" (last tick should be under 3 hours) |
| Everything at once | **Settings → Go-live check** (managers). "Fix" lines first, then "Look". |

## 2. Update to the latest version

```
sudo literasift-update
journalctl -u literasift-update -n 30
```
Then hard refresh in the browser (Ctrl+Shift+R). The update checks the new code before swapping it in and **rolls back by itself** if the service does not become healthy. If it says it rolled back, read the log lines above it.

## 3. Roll back by hand

If something is wrong after an update, go back to the previous version:
1. `journalctl -u literasift-update -n 60` to find the previous commit.
2. Check out that commit in `/opt/literasift-src`, then run `sudo literasift-update` again (it deploys the configured branch; ask the developer to move the branch back first, never edit the VPS code by hand).

## 4. Backups and restore

- **Daily backup:** the server makes one about 90 seconds after start, then every day (shown in **Settings → Backups**). Copies are kept on the VPS, in the folder named in that card; `deploy/enable-backups.sh` adds a second daily archive in `/var/backups/literasift` (last 14 kept).
- **Back up now / test it:** Settings → Backups → *Back up now*, then *Test the latest backup* (opens it as a copy and checks it). Do this once before go-live and after any large change.
- **Check the store:** `DATA_DIR=/var/lib/literasift node /opt/literasift/server/store-admin.mjs check`
- **Restore:** stop the service, restore, start it:
  ```
  systemctl stop literasift
  DATA_DIR=/var/lib/literasift node /opt/literasift/server/store-admin.mjs restore <backup-file>
  systemctl start literasift
  ```
  The current database is kept beside the restored one. Tell the managers what time the data goes back to.
- **Go back to an earlier state version** (a bad bulk change, for example): `store-admin.mjs versions`, then `store-admin.mjs rollback <version>`. The last 20 versions, and which collections each one changed, are also listed under Settings → Backups → State versions.
- **See what a change touched:** `store-admin.mjs diff <from> <to>` lists the collections (runs, assignments, settings, ...) that differ between two versions, with their sizes.
- **Version history format (since release E3):** each version stores only the collections that changed; the newest 2,000 versions are kept. Versions written by older releases are converted a few at a time on each save, each one checked byte for byte. To convert the rest at once: `store-admin.mjs compact-history`.
- **Going back to a release older than E3:** stop the service, run `store-admin.mjs backup`, then `store-admin.mjs expand-history` (writes every version back as a full copy, the format older releases read), deploy the older release, start the service. The automatic rollback after a failed deploy needs none of this: the older release keeps working, and its new versions are picked up and converted when E3 runs again.
- Move a copy of the newest backup **off the VPS** regularly (another machine or storage). A backup that lives only on the same disk is not a backup.

## 5. People and sign-in

- Add or reset a password: `literasift-user set person@company.com` (prompts for the password; never put passwords in chat or tickets).
- Remove sign-in access: `literasift-user remove person@company.com`; list: `literasift-user list`.
- Roles (DE, QC, medical reviewer, manager) are set in the app: **Team** tab. A person needs both a password here and a profile there.
- Too many wrong passwords block that email and IP for 15 minutes; wait, do not restart the service.

## 6. Common problems

| Symptom | Likely cause and action |
|---|---|
| "Automatic pull is running" is red | The service was stopped or crashed: `systemctl restart literasift`, then check the log. Missed days are caught up from the window ledger on the next ticks; check **Search & Pull → PubMed alerts** the next morning. |
| Counts differ from the client's PubMed alert email | Check the client's date basis (**Clients**: *Count like PubMed alerts*) and the IRD rule. The reconcile tool in Search & Pull lists each PMID that differs and why. |
| A page is slow | Hard refresh. If it persists, `journalctl -u literasift -n 100` and note the time; send the developer the log lines and what was open. |
| Someone is away or left | **Allocation → Reassign work**: move everything they hold to another person, with a reason (it is audited). |
| A case clock is red | **This Week → Reporting clocks**. Reassign if the holder is away; escalate to the medical reviewer. |
| Disk full | `df -h /var/lib/literasift`. Delete old files in `/var/backups/literasift` first, never the data directory. |

## 7. Before go-live (tick all)

- [ ] **Settings → Go-live check** shows no "Fix" lines; every "Look" line is understood.
- [ ] A backup was made **and** tested the same day; one copy is off the VPS.
- [ ] Every person can sign in; each has the right role; at least two managers.
- [ ] Every client has molecules, a team (DE + QC + medical reviewer) and the right counting basis.
- [ ] One dry-run week with real clients: pull, allocate, screen, QC, Word files, medical review, client pack.
- [ ] The on-call person has this page and the VPS login.
