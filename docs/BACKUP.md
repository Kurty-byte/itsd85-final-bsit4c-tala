# Database Backup & Restore

Tala keeps every attendance session, roster, card hash, and audit entry in one PostgreSQL database. This guide covers how that database is backed up and how to restore it. Technical rules are in [SPEC.md](SPEC.md) Section 9.

## What is backed up

- **Included:** the whole `tala` database (all tables, including `audit_logs` and `schema_migrations`), as an encrypted `pg_dump` file.
- **Not included:** the root `.env` file (secrets). Copy it by hand once (see below).
- **Where:** `./backups/` next to `docker-compose.yml` on the server. The files are named `tala-YYYYMMDD-HHmmss-<kind>.dump.enc`, with the time in lab time (`LAB_TZ`).
- **When:**
  - every night at 02:00 lab time (if the server was off, it runs as soon as it is back);
  - automatically before database migrations run (kind `pre-migration`);
  - when an admin presses **Back up now** on `/admin/backups`, or runs the terminal command below.
- **Kept:** nightly backups for the last 7 days plus one per week for 4 weeks, and the last 5 manual and the last 5 pre-migration backups. Older files are deleted automatically.

The files are encrypted (AES-256-GCM) with `BACKUP_ENCRYPTION_KEY`. A downloaded backup shows no readable student data without the key.

## One-time setup

1. Generate the key and add it to the root `.env`:

   ```bash
   printf '\nBACKUP_ENCRYPTION_KEY=%s\n' "$(openssl rand -hex 32)" >> .env
   ```

2. Create the backups folder **before** the first `docker compose up`. If Docker creates it, it is owned by root and the backend (uid 1000) cannot write to it.

   ```bash
   mkdir -p backups  
   ```

3. Rebuild and start: `docker compose up -d --build`.

4. **Copy `.env` off this machine** (USB stick, password manager). It holds `BACKUP_ENCRYPTION_KEY` and `RFID_HMAC_SECRET`.

   > **Lose the key = lose the backups.** Nobody can decrypt a backup without the key that encrypted it. Changing the key later does not re-encrypt old files: keep the old key as long as you keep the old backups.

## Check that backups run

- `/admin` (System Health): the **Database Backups** card is red if the newest backup is older than 26 hours or the last attempt failed.
- `/admin/backups`: the list, the next nightly time, and the error message of any failed attempt.

## Back up from the terminal

```bash
docker compose exec backend node dist/backup/cli.js
```

This writes a `manual` backup to `./backups`. It fails with a message if another backup is running.

## Copy a backup off the machine

Use **Download** on `/admin/backups`, or copy files from `./backups/`. Off-machine copies are not automatic: a dead disk or a stolen laptop loses every backup kept only in `./backups`.

## Restore

Restore **replaces the whole database** with the backup. Everything written after that backup is lost, including newer audit entries. Do it outside class hours: the kiosks stay connected to the broker while the backend is stopped, so taps during the restore are lost.

1. Pick the file in `./backups/` (or copy a downloaded file there).
2. Stop the backend:

   ```bash
   docker compose stop backend
   ```

3. Run the restore. It asks you to type the database name (`tala`) to confirm.

   ```bash
   docker compose run --rm --no-deps backend node dist/backup/restore.js /app/backups/tala-20261128-020000-nightly.dump.enc
   ```

   The file is fully decrypted and checked **before** the database is touched. A wrong key or a damaged file stops here and nothing changes. After the check, the restore empties the database and loads the backup in one transaction. If that last step fails, the database is left **empty**: run the same command again.

4. Start the backend:

   ```bash
   docker compose start backend
   ```

   If the backup is from before a migration, the backend applies the newer migrations on start (taking a pre-migration backup first).

The restore is recorded in the audit log as **Database restored** (`RESTORE_PERFORMED`, no actor).

## Practice a restore on a throwaway database

Never practice on `tala`. Use a copy:

```bash
# 1. Create the throwaway database
docker compose exec postgres createdb -U tala tala_restore_drill

# 2. Restore into it (DATABASE_URL points at the drill database; type tala_restore_drill to confirm)
docker compose run --rm --no-deps \
  -e DATABASE_URL="postgres://tala:<POSTGRES_PASSWORD>@postgres:5432/tala_restore_drill" \
  backend node dist/backup/restore.js /app/backups/<file>

# 3. Check the data, then drop it
docker compose exec postgres psql -U tala -d tala_restore_drill -c "SELECT count(*) FROM users"
docker compose exec postgres dropdb -U tala tala_restore_drill
```

## Troubleshooting

- **Backend does not start, log says `pre-migration backup failed, not migrating`:** the backup before a migration failed, so the migration did not run. Fix the cause (usually `./backups` not writable or the disk is full), then `docker compose up -d backend`.
- **`docker compose up` says `set BACKUP_ENCRYPTION_KEY in .env`:** add the key (One-time setup, step 1).
- **`EACCES` writing to `/app/backups`:** `sudo chown 1000:1000 backups` on the host.
- **Backups in development (`npm run dev`, `npm run migrate` on the host):** host scripts load root `.env` and then `backend/.env`, so the production key would switch backups on for them too, writing into the same `./backups` folder (and its `last-run.json`) and needing `pg_dump` 17 on the host. Put an empty `BACKUP_ENCRYPTION_KEY=` in `backend/.env` to keep backups off on the host; without a key nothing fails.
