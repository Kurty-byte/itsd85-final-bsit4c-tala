import type { Conn, Db } from "../db/pool.js";
import { tx } from "../db/tx.js";
import { fail, ok, type Failure, type Result } from "../shared/result.js";
import { parseStudentCsv } from "./csv-import.js";
import { generateTemporaryPassword, hashPassword } from "./passwords.js";
import { hashUid } from "./rfid.js";
import type {
  EnrollmentBatchCreateResult,
  EnrollmentBatchDetail,
  EnrollmentBatchItem,
  EnrollmentBatchStatus,
  EnrollmentBatchSummary,
  ImportError,
} from "./types.js";

const BATCH_SELECT = `
  SELECT b.id, b.name, b.status, b.created_by, b.created_at, b.updated_at,
         count(i.user_id)::int AS total_count,
         count(i.user_id) FILTER (WHERE u.rfid_uid_hash IS NOT NULL)::int AS enrolled_count
  FROM enrollment_batches b
  LEFT JOIN enrollment_batch_items i ON i.batch_id = b.id
  LEFT JOIN users u ON u.id = i.user_id`;

const ITEM_SELECT = `
  SELECT i.position, u.id AS user_id, u.f_name, u.m_name, u.l_name, u.suffix, u.full_name,
         u.student_id, u.email, (u.rfid_uid_hash IS NOT NULL) AS has_rfid, u.rfid_blocked_at,
         u.is_active, i.was_created
  FROM enrollment_batch_items i
  JOIN users u ON u.id = i.user_id
  WHERE i.batch_id = $1
  ORDER BY i.position ASC`;

export function createEnrollmentBatches({ db, rfidSecret }: { db: Db; rfidSecret: string }) {
  const getSummary = async (id: string, conn: Conn = db): Promise<EnrollmentBatchSummary | null> =>
    (await conn.query<EnrollmentBatchSummary>(`${BATCH_SELECT} WHERE b.id = $1 GROUP BY b.id`, [id])).rows[0] ?? null;

  const getDetail = async (id: string, conn: Conn = db): Promise<EnrollmentBatchDetail | null> => {
    const batch = await getSummary(id, conn);
    if (!batch) return null;
    const items = (await conn.query<EnrollmentBatchItem>(ITEM_SELECT, [id])).rows;
    return { batch, items };
  };

  return {
    async list(f: { status?: EnrollmentBatchStatus; limit: number; offset: number }) {
      const where: string[] = [];
      const params: unknown[] = [];
      if (f.status) where.push(`b.status = $${params.push(f.status)}`);
      const w = where.length ? `WHERE ${where.join(" AND ")}` : "";
      const items = (
        await db.query<EnrollmentBatchSummary>(
          `${BATCH_SELECT} ${w} GROUP BY b.id ORDER BY b.created_at DESC, b.id LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
          [...params, f.limit, f.offset],
        )
      ).rows;
      const total = (await db.query<{ n: number }>(`SELECT count(*)::int AS n FROM enrollment_batches b ${w}`, params)).rows[0].n;
      return { items, total };
    },

    async get(id: string): Promise<Result<EnrollmentBatchDetail, Failure>> {
      const d = await getDetail(id);
      return d ? ok(d) : fail("NOT_FOUND", "enrollment batch not found");
    },

    async update(id: string, patch: { name?: string; status?: EnrollmentBatchStatus }): Promise<Result<EnrollmentBatchSummary, Failure>> {
      const sets: string[] = [];
      const params: unknown[] = [];
      if (patch.name !== undefined) {
        const trimmed = patch.name.trim();
        if (!trimmed) return fail("VALIDATION_ERROR", "batch name cannot be empty");
        sets.push(`name = $${params.push(trimmed)}`);
      }
      if (patch.status !== undefined) sets.push(`status = $${params.push(patch.status)}`);
      if (!sets.length) {
        const current = await getSummary(id);
        return current ? ok(current) : fail("NOT_FOUND", "enrollment batch not found");
      }
      sets.push("updated_at = NOW()");
      const { rowCount } = await db.query(`UPDATE enrollment_batches SET ${sets.join(", ")} WHERE id = $${params.push(id)}`, params);
      if (!rowCount) return fail("NOT_FOUND", "enrollment batch not found");
      return ok((await getSummary(id))!);
    },

    async remove(id: string): Promise<Result<null, Failure>> {
      const { rowCount } = await db.query("DELETE FROM enrollment_batches WHERE id = $1", [id]);
      return rowCount ? ok(null) : fail("NOT_FOUND", "enrollment batch not found");
    },

    async enrollSchedules(id: string, scheduleIds: string[]): Promise<Result<{ added_count: number }, Failure>> {
      if (!scheduleIds.length) return fail("VALIDATION_ERROR", "at least one schedule_id is required");
      return tx(db, async (c) => {
        const batch = await c.query("SELECT 1 FROM enrollment_batches WHERE id = $1", [id]);
        if (!batch.rowCount) return fail("NOT_FOUND", "enrollment batch not found");
        const found = await c.query<{ id: string }>("SELECT id FROM class_schedules WHERE id = ANY($1::uuid[])", [scheduleIds]);
        if (found.rowCount !== scheduleIds.length) return fail("VALIDATION_ERROR", "one or more schedule_ids do not exist");

        const ins = await c.query(
          `INSERT INTO class_enrollments (schedule_id, user_id)
           SELECT s.id, u.id
           FROM unnest($1::uuid[]) AS s(id)
           CROSS JOIN enrollment_batch_items i
           JOIN users u ON u.id = i.user_id
           WHERE i.batch_id = $2 AND u.is_active = TRUE
           ON CONFLICT DO NOTHING`,
          [scheduleIds, id],
        );
        await c.query("UPDATE enrollment_batches SET updated_at = NOW() WHERE id = $1", [id]);
        return ok({ added_count: ins.rowCount ?? 0 });
      });
    },

    /**
     * Match-or-Create CSV batch creation (all-or-nothing on validation/conflicts).
     * Existing STUDENT accounts matched by email or student_id keep their profile/password;
     * new students get a one-time temporary password.
     */
    async create(
      actorId: string,
      input: { csv: string; name?: string; scheduleIds?: string[] },
    ): Promise<Result<EnrollmentBatchCreateResult, Failure>> {
      const parsed = parseStudentCsv(input.csv);
      if (!parsed.ok) {
        return fail("IMPORT_INVALID", "enrollment batch CSV rejected", { errors: parsed.errors });
      }
      if (parsed.errors.length) {
        return fail("IMPORT_INVALID", "enrollment batch CSV rejected", { errors: parsed.errors.sort((a, b) => a.row - b.row) });
      }
      const rows = parsed.rows;
      const scheduleIds = [...new Set(input.scheduleIds ?? [])];

      if (scheduleIds.length) {
        const found = await db.query<{ id: string }>("SELECT id FROM class_schedules WHERE id = ANY($1::uuid[])", [scheduleIds]);
        if (found.rowCount !== scheduleIds.length) return fail("VALIDATION_ERROR", "one or more schedule_ids do not exist");
      }

      const hashes = await Promise.all(rows.map((r) => (r.uid ? hashUid(r.uid, rfidSecret) : Promise.resolve(null))));

      const existing = await db.query<{
        id: string;
        email: string;
        student_id: string | null;
        role: string;
        rfid_uid_hash: string | null;
      }>(
        "SELECT id, email, student_id, role, rfid_uid_hash FROM users WHERE email = ANY($1) OR student_id = ANY($2) OR rfid_uid_hash = ANY($3)",
        [rows.map((r) => r.email), rows.map((r) => r.student_id), hashes.filter(Boolean)],
      );

      const byEmail = new Map(existing.rows.map((u) => [u.email, u]));
      const byStudentId = new Map(existing.rows.filter((u) => u.student_id).map((u) => [u.student_id!, u]));
      const byCard = new Map(existing.rows.filter((u) => u.rfid_uid_hash).map((u) => [u.rfid_uid_hash!, u]));

      const errors: ImportError[] = [];
      type ResolvedRow =
        | { kind: "CREATE"; row: (typeof rows)[number]; hash: string | null }
        | { kind: "MATCH"; row: (typeof rows)[number]; userId: string; bindHash: string | null; alreadyHasRfid: boolean };
      const resolved: ResolvedRow[] = [];
      const matchedIds = new Set<string>();

      rows.forEach((r, i) => {
        const hash = hashes[i];
        const emailMatch = byEmail.get(r.email);
        const sidMatch = byStudentId.get(r.student_id);
        const cardOwner = hash ? byCard.get(hash) : undefined;

        if (emailMatch && sidMatch && emailMatch.id !== sidMatch.id) {
          errors.push({ row: r.row, field: "student_id", message: "email and student_id belong to different existing accounts" });
          return;
        }
        const matched = emailMatch ?? sidMatch;
        if (matched && matched.role !== "STUDENT") {
          errors.push({ row: r.row, field: "email", message: "matches a non-student account" });
          return;
        }
        if (cardOwner && (!matched || cardOwner.id !== matched.id)) {
          errors.push({ row: r.row, field: "rfid_uid", message: "card is already bound to another user" });
          return;
        }
        if (matched) {
          if (matchedIds.has(matched.id)) {
            errors.push({ row: r.row, field: "email", message: "resolves to the same student as another row in this file" });
            return;
          }
          matchedIds.add(matched.id);
          const alreadyHasRfid = Boolean(matched.rfid_uid_hash);
          const bindHash = hash && !alreadyHasRfid ? hash : null;
          resolved.push({ kind: "MATCH", row: r, userId: matched.id, bindHash, alreadyHasRfid });
        } else {
          resolved.push({ kind: "CREATE", row: r, hash });
        }
      });

      if (errors.length) {
        return fail("IMPORT_INVALID", "enrollment batch CSV rejected", { errors: errors.sort((a, b) => a.row - b.row) });
      }

      const preparedNew = await Promise.all(
        resolved.map(async (entry) => {
          if (entry.kind !== "CREATE") return null;
          const temp = generateTemporaryPassword();
          return { temp, passwordHash: await hashPassword(temp) };
        }),
      );

      const batchName = input.name?.trim() || `Batch ${new Date().toISOString().slice(0, 10)}`;

      try {
        return await tx(db, async (c) => {
          const { rows: bRows } = await c.query<{ id: string }>(
            "INSERT INTO enrollment_batches (name, created_by) VALUES ($1, $2) RETURNING id",
            [batchName, actorId],
          );
          const batchId = bRows[0].id;

          const created: EnrollmentBatchCreateResult["created"] = [];
          let matchedCount = 0;
          let alreadyHasRfidCount = 0;

          for (let idx = 0; idx < resolved.length; idx++) {
            const item = resolved[idx];
            let userId: string;
            let wasCreated = false;

            if (item.kind === "CREATE") {
              const creds = preparedNew[idx]!;
              const { rows: ins } = await c.query<{ id: string; full_name: string }>(
                `INSERT INTO users (f_name, m_name, l_name, suffix, email, password_hash, role, student_id, rfid_uid_hash, must_change_password)
                 VALUES ($1, $2, $3, $4, $5, $6, 'STUDENT', $7, $8, TRUE)
                 RETURNING id, full_name`,
                [item.row.f_name, item.row.m_name, item.row.l_name, item.row.suffix, item.row.email, creds.passwordHash, item.row.student_id, item.hash],
              );
              userId = ins[0].id;
              wasCreated = true;
              if (item.hash) alreadyHasRfidCount++;
              created.push({
                id: userId,
                full_name: ins[0].full_name,
                student_id: item.row.student_id,
                email: item.row.email,
                temporary_password: creds.temp,
              });
            } else {
              userId = item.userId;
              matchedCount++;
              if (item.alreadyHasRfid || item.bindHash) alreadyHasRfidCount++;
              if (item.bindHash) {
                await c.query("UPDATE users SET rfid_uid_hash = $1, rfid_blocked_at = NULL WHERE id = $2", [item.bindHash, userId]);
              }
            }

            await c.query(
              "INSERT INTO enrollment_batch_items (batch_id, position, user_id, was_created) VALUES ($1, $2, $3, $4)",
              [batchId, idx + 1, userId, wasCreated],
            );
          }

          if (scheduleIds.length) {
            await c.query(
              `INSERT INTO class_enrollments (schedule_id, user_id)
               SELECT s.id, u.id
               FROM unnest($1::uuid[]) AS s(id)
               CROSS JOIN enrollment_batch_items i
               JOIN users u ON u.id = i.user_id
               WHERE i.batch_id = $2 AND u.is_active = TRUE
               ON CONFLICT DO NOTHING`,
              [scheduleIds, batchId],
            );
          }

          const detail = (await getDetail(batchId, c))!;
          return ok({
            batch: detail.batch,
            items: detail.items,
            summary: {
              total: resolved.length,
              created_count: created.length,
              matched_count: matchedCount,
              already_has_rfid_count: alreadyHasRfidCount,
            },
            created,
          });
        });
      } catch (err) {
        if ((err as { code?: string }).code === "23505") {
          return fail("IMPORT_INVALID", "enrollment batch CSV rejected", {
            errors: [{ row: 1, field: "file", message: "a value conflicts with an account created meanwhile; retry" }],
          });
        }
        throw err;
      }
    },
  };
}
