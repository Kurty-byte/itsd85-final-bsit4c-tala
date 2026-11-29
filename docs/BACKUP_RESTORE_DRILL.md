# Database Backup & Restore Drill Record

> **Requirement:** ITSD 85 Requirement `D4` & Section 7.7 (*Deployment and Operations Manual — Backup and Restore Verification*)  
> **Related Guide:** [BACKUP.md](BACKUP.md)

---

## 1. Drill Summary

| Field | Value |
| :--- | :--- |
| **Drill Date & Time** | 2026-11-29 (~18:08 Asia/Manila) |
| **Operator** | Kurt Vincent M. Velasco |
| **Backup File Tested** | `backups/tala-20261129-100259-nightly.dump.enc` |
| **Backup Kind** | Automated Nightly (`pg_dump` custom format, AES-256-GCM encrypted) |
| **File Size** | 383,482 bytes (~374.5 KiB) |
| **Target Database** | `tala_restore_drill` (throwaway database on `postgres:17`; production `tala` untouched) |
| **Restore Tool** | `backend` container — `node dist/backup/restore.js` (`postgresql-client-17`) |
| **Result** | **PASS** — Decryption verified, schema and data restored cleanly, row counts verified, throwaway DB dropped |

---

## 2. Procedure Executed

1. Created an empty throwaway database (`tala_restore_drill`) inside the running `postgres:17` container.
2. Loaded environment variables from `.env` (`BACKUP_ENCRYPTION_KEY`, `POSTGRES_PASSWORD`) without printing any secret values.
3. Executed `dist/backup/restore.js` against `/app/backups/tala-20261129-100259-nightly.dump.enc` targeting `tala_restore_drill`, confirming the interactive database-name safety prompt (`tala_restore_drill`).
4. Verified AES-256-GCM decryption, transactional `pg_restore` completion, and non-zero row counts across core domain tables.
5. Dropped the temporary `tala_restore_drill` database after verification.

---

## 3. Verified Row Counts

| Table | Restored Rows |
| :--- | ---: |
| `users` | 278 |
| `laboratories` | 8 |
| `workstations` | 143 |
| `class_schedules` | 28 |
| `attendance_sessions` | 6,103 |
| `audit_logs` | 33 |

*(Note: `audit_logs` includes the automatically recorded `RESTORE_PERFORMED` entry written at the end of the restore transaction.)*

---

## 4. Command Transcript

```bash
$ docker compose exec postgres createdb -U tala tala_restore_drill

$ set -a; source .env; set +a
$ docker compose run --rm --no-deps \
    -e DATABASE_URL="postgres://tala:${POSTGRES_PASSWORD}@postgres:5432/tala_restore_drill" \
    backend node dist/backup/restore.js /app/backups/tala-20261129-100259-nightly.dump.enc
Container tala-backend-run-d0fe31ab34ec Creating
Container tala-backend-run-d0fe31ab34ec Created
This ERASES database "tala_restore_drill" and replaces it with /app/backups/tala-20261129-100259-nightly.dump.enc.
Type the database name to confirm: tala_restore_drill
restored /app/backups/tala-20261129-100259-nightly.dump.enc into "tala_restore_drill". Start the backend; it applies any newer migrations (after a pre-migration backup).

$ docker compose exec postgres psql -U tala -d tala_restore_drill -c "
  SELECT 'users' AS tbl, count(*) FROM users
  UNION ALL SELECT 'laboratories', count(*) FROM laboratories
  UNION ALL SELECT 'workstations', count(*) FROM workstations
  UNION ALL SELECT 'class_schedules', count(*) FROM class_schedules
  UNION ALL SELECT 'attendance_sessions', count(*) FROM attendance_sessions
  UNION ALL SELECT 'audit_logs', count(*) FROM audit_logs;
"
         tbl         | count
---------------------+-------
 users               |   278
 laboratories        |     8
 workstations        |   143
 class_schedules     |    28
 attendance_sessions |  6103
 audit_logs          |    33
(6 rows)

$ docker compose exec postgres dropdb -U tala tala_restore_drill
```
