import crypto from "node:crypto";
import type pg from "pg";
import { recordAudit } from "../audit/record.js";
import type { Db } from "../db/pool.js";
import { tx } from "../db/tx.js";
import type { Clock } from "../shared/clock.js";
import type { Principal } from "../shared/principal.js";
import { fail, ok, type Failure, type Result } from "../shared/result.js";
import type { RoomRequestStatus, RoomUseCreateInput, RoomUseLog, RoomUseOptions, RoomUseRequest } from "./types.js";

type R<T> = Promise<Result<T, Failure>>;

const SELECT_REQUEST = `
  SELECT r.id, r.permission_code, r.lab_id, l.room_name,
         r.requester_id, req.full_name AS requester_name, req.role AS requester_role, req.student_id AS requester_student_id,
         r.endorser_id, end_u.full_name AS endorser_name,
         r.custodian_id, cus.full_name AS custodian_name,
         to_char(r.request_date, 'YYYY-MM-DD') AS request_date,
         to_char(r.start_time, 'HH24:MI') AS start_time,
         to_char(r.end_time, 'HH24:MI') AS end_time,
         r.purpose, r.status, r.endorser_remark, r.custodian_remark,
         r.created_at, r.endorsed_at, r.decided_at, r.cancelled_at
  FROM room_use_requests r
  JOIN laboratories l ON l.id = r.lab_id
  JOIN users req ON req.id = r.requester_id
  LEFT JOIN users end_u ON end_u.id = r.endorser_id
  LEFT JOIN users cus ON cus.id = r.custodian_id`;

function genPermissionCode(requestDate: string): string {
  const year = requestDate.slice(0, 4);
  const code = crypto.randomBytes(3).toString("hex").toUpperCase();
  return `RUR-${year}-${code}`;
}

async function hasSlotConflict(
  c: pg.PoolClient | Db,
  labId: string,
  requestDate: string,
  startTime: string,
  endTime: string,
  excludeId?: string,
): Promise<boolean> {
  const sched = await c.query(
    `SELECT 1
     FROM class_schedules cs
     JOIN semesters sem ON sem.id = cs.semester_id
     WHERE cs.lab_id = $1
       AND sem.is_active = TRUE
       AND cs.day_of_week = EXTRACT(DOW FROM $2::date)::int
       AND cs.start_time < $4::time
       AND cs.end_time > $3::time
     LIMIT 1`,
    [labId, requestDate, startTime, endTime],
  );
  if (sched.rowCount) return true;

  const approved = await c.query(
    `SELECT 1
     FROM room_use_requests r
     WHERE r.lab_id = $1
       AND r.request_date = $2::date
       AND r.status = 'APPROVED'
       AND r.start_time < $4::time
       AND r.end_time > $3::time
       ${excludeId ? "AND r.id <> $5" : ""}
     LIMIT 1`,
    excludeId ? [labId, requestDate, startTime, endTime, excludeId] : [labId, requestDate, startTime, endTime],
  );
  return Boolean(approved.rowCount);
}

export function createRoomRequests(deps: { db: Db; clock: Clock; labTz: string }) {
  const { db, clock, labTz } = deps;

  return {
    async options(): Promise<RoomUseOptions> {
      const [labs, instructors] = await Promise.all([
        db.query<{ id: string; room_name: string }>(
          "SELECT id, room_name FROM laboratories WHERE is_active = TRUE ORDER BY lower(room_name)",
        ),
        db.query<{ id: string; full_name: string }>(
          "SELECT id, full_name FROM users WHERE role = 'INSTRUCTOR' AND is_active = TRUE ORDER BY lower(l_name), lower(f_name)",
        ),
      ]);
      return { labs: labs.rows, instructors: instructors.rows };
    },

    async list(
      actor: Principal,
      filter: {
        statuses?: RoomRequestStatus[];
        lab_id?: string;
        from?: string;
        to?: string;
        mine?: boolean;
        limit?: number;
        offset?: number;
      } = {},
    ): Promise<{ items: RoomUseRequest[]; total: number }> {
      if (actor.role === "ADMIN") return { items: [], total: 0 };
      const where: string[] = [];
      const params: unknown[] = [];
      const add = (cond: string, val: unknown) => {
        params.push(val);
        where.push(cond.replace("?", `$${params.length}`));
      };

      if (actor.role === "STUDENT") {
        add("r.requester_id = ?", actor.id);
      } else if (actor.role === "INSTRUCTOR") {
        if (filter.mine) {
          add("r.requester_id = ?", actor.id);
        } else {
          params.push(actor.id);
          where.push(`(r.requester_id = $${params.length} OR r.endorser_id = $${params.length})`);
        }
      } else if (filter.mine) {
        add("r.requester_id = ?", actor.id);
      }

      if (filter.statuses?.length) add("r.status = ANY(?::room_request_status[])", filter.statuses);
      if (filter.lab_id) add("r.lab_id = ?", filter.lab_id);
      if (filter.from) add("r.request_date >= ?::date", filter.from);
      if (filter.to) add("r.request_date <= ?::date", filter.to);

      const clause = where.length ? `WHERE ${where.join(" AND ")}` : "";
      const limit = Math.min(Math.max(filter.limit ?? 50, 1), 200);
      const offset = Math.max(filter.offset ?? 0, 0);

      const [rows, total] = await Promise.all([
        db.query<RoomUseRequest>(
          `${SELECT_REQUEST} ${clause} ORDER BY r.created_at DESC, r.id LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
          [...params, limit, offset],
        ),
        db.query<{ count: string }>(`SELECT count(*)::text AS count FROM room_use_requests r ${clause}`, params),
      ]);
      return { items: rows.rows, total: Number(total.rows[0].count) };
    },

    async getById(actor: Principal, id: string): R<RoomUseRequest> {
      if (actor.role === "ADMIN") return fail("FORBIDDEN", "not allowed to view room use requests");
      const row = (await db.query<RoomUseRequest>(`${SELECT_REQUEST} WHERE r.id = $1`, [id])).rows[0];
      if (!row) return fail("NOT_FOUND", "room use request not found");
      if (
        actor.role === "STUDENT" &&
        row.requester_id !== actor.id
      ) {
        return fail("FORBIDDEN", "not allowed to view this room use request");
      }
      if (
        actor.role === "INSTRUCTOR" &&
        row.requester_id !== actor.id &&
        row.endorser_id !== actor.id
      ) {
        return fail("FORBIDDEN", "not allowed to view this room use request");
      }
      const logs = await db.query<RoomUseLog>(
        "SELECT id, request_id, user_id, time_in, time_out FROM room_use_logs WHERE request_id = $1 ORDER BY time_in ASC",
        [id],
      );
      return ok({ ...row, logs: logs.rows });
    },

    async create(actor: Principal, input: RoomUseCreateInput): R<RoomUseRequest> {
      if (actor.role !== "STUDENT" && actor.role !== "INSTRUCTOR") {
        return fail("FORBIDDEN", "only students and instructors can submit room use requests");
      }
      const purpose = input.purpose.trim();
      if (!purpose) return fail("VALIDATION_ERROR", "purpose is required");
      if (input.end_time <= input.start_time) {
        return fail("VALIDATION_ERROR", "end_time must be after start_time");
      }

      const lab = (
        await db.query<{ id: string; is_active: boolean }>("SELECT id, is_active FROM laboratories WHERE id = $1", [input.lab_id])
      ).rows[0];
      if (!lab) return fail("NOT_FOUND", "laboratory not found");
      if (!lab.is_active) return fail("LAB_INACTIVE", "laboratory is inactive");

      let endorserId: string | null = null;
      if (actor.role === "STUDENT") {
        if (!input.endorser_id) {
          return fail("VALIDATION_ERROR", "endorser_id is required for student requests");
        }
        const inst = (
          await db.query<{ id: string }>(
            "SELECT id FROM users WHERE id = $1 AND role = 'INSTRUCTOR' AND is_active = TRUE",
            [input.endorser_id],
          )
        ).rows[0];
        if (!inst) return fail("VALIDATION_ERROR", "endorser_id must reference an active instructor");
        endorserId = inst.id;
      }

      if (await hasSlotConflict(db, input.lab_id, input.request_date, input.start_time, input.end_time)) {
        return fail("SLOT_CONFLICT", "laboratory already has a class schedule or approved request during this slot");
      }

      const initialStatus: RoomRequestStatus =
        actor.role === "STUDENT" ? "PENDING_ENDORSEMENT" : "PENDING_CUSTODIAN_APPROVAL";

      return tx(db, async (c) => {
        const inserted = (
          await c.query<{ id: string }>(
            `INSERT INTO room_use_requests
               (lab_id, requester_id, endorser_id, request_date, start_time, end_time, purpose, status)
             VALUES ($1, $2, $3, $4::date, $5::time, $6::time, $7, $8)
             RETURNING id`,
            [input.lab_id, actor.id, endorserId, input.request_date, input.start_time, input.end_time, purpose, initialStatus],
          )
        ).rows[0];

        const view = (await c.query<RoomUseRequest>(`${SELECT_REQUEST} WHERE r.id = $1`, [inserted.id])).rows[0];
        await recordAudit(c, actor, {
          action: "ROOM_REQUEST_CREATED",
          target_type: "room_use_request",
          target_id: view.id,
          target_label: `${view.room_name} ${view.request_date} ${view.start_time}-${view.end_time}`,
          details: { from_status: null, to_status: view.status },
        });
        return ok(view);
      });
    },

    async endorse(
      actor: Principal,
      id: string,
      input: { decision: "ENDORSE" | "DECLINE"; remark?: string },
    ): R<RoomUseRequest> {
      if (actor.role !== "INSTRUCTOR") return fail("FORBIDDEN", "only instructors can endorse requests");
      const remark = input.remark?.trim() || null;
      if (input.decision === "DECLINE" && !remark) {
        return fail("VALIDATION_ERROR", "remark is required when declining a request");
      }

      return tx(db, async (c) => {
        const current = (
          await c.query<{ id: string; endorser_id: string | null; status: RoomRequestStatus }>(
            "SELECT id, endorser_id, status FROM room_use_requests WHERE id = $1 FOR UPDATE",
            [id],
          )
        ).rows[0];
        if (!current) return fail("NOT_FOUND", "room use request not found");
        if (current.endorser_id !== actor.id) return fail("FORBIDDEN", "you are not the assigned endorser");
        if (current.status !== "PENDING_ENDORSEMENT") {
          return fail("INVALID_STATE", `request is ${current.status}, expected PENDING_ENDORSEMENT`);
        }

        const now = clock.now();
        if (input.decision === "ENDORSE") {
          await c.query(
            `UPDATE room_use_requests
             SET status = 'PENDING_CUSTODIAN_APPROVAL', endorser_remark = $2, endorsed_at = $3
             WHERE id = $1`,
            [id, remark, now],
          );
        } else {
          await c.query(
            `UPDATE room_use_requests
             SET status = 'REJECTED', endorser_remark = $2, decided_at = $3
             WHERE id = $1`,
            [id, remark, now],
          );
        }

        const view = (await c.query<RoomUseRequest>(`${SELECT_REQUEST} WHERE r.id = $1`, [id])).rows[0];
        await recordAudit(c, actor, {
          action: "ROOM_REQUEST_ENDORSED",
          target_type: "room_use_request",
          target_id: id,
          target_label: `${view.room_name} ${view.request_date} ${view.start_time}-${view.end_time}`,
          details: { from_status: current.status, to_status: view.status },
        });
        return ok(view);
      });
    },

    async review(
      actor: Principal,
      id: string,
      input: { decision: "APPROVE" | "REJECT"; remark?: string },
    ): R<RoomUseRequest> {
      if (actor.role !== "CUSTODIAN") return fail("FORBIDDEN", "only custodians can review room use requests");
      const remark = input.remark?.trim() || null;
      if (input.decision === "REJECT" && !remark) {
        return fail("VALIDATION_ERROR", "remark is required when rejecting a request");
      }

      return tx(db, async (c) => {
        const current = (
          await c.query<{
            id: string;
            lab_id: string;
            request_date: string;
            start_time: string;
            end_time: string;
            status: RoomRequestStatus;
          }>(
            `SELECT id, lab_id, to_char(request_date, 'YYYY-MM-DD') AS request_date,
                    to_char(start_time, 'HH24:MI:SS') AS start_time,
                    to_char(end_time, 'HH24:MI:SS') AS end_time,
                    status
             FROM room_use_requests WHERE id = $1 FOR UPDATE`,
            [id],
          )
        ).rows[0];
        if (!current) return fail("NOT_FOUND", "room use request not found");
        if (current.status !== "PENDING_CUSTODIAN_APPROVAL") {
          return fail("INVALID_STATE", `request is ${current.status}, expected PENDING_CUSTODIAN_APPROVAL`);
        }

        const now = clock.now();
        let autoRejectedIds: string[] = [];
        if (input.decision === "REJECT") {
          await c.query(
            `UPDATE room_use_requests
             SET status = 'REJECTED', custodian_id = $2, custodian_remark = $3, decided_at = $4
             WHERE id = $1`,
            [id, actor.id, remark, now],
          );
        } else {
          await c.query("SELECT pg_advisory_xact_lock(hashtext($1))", [current.lab_id]);
          if (await hasSlotConflict(c, current.lab_id, current.request_date, current.start_time, current.end_time, id)) {
            return fail("SLOT_CONFLICT", "slot now conflicts with a class schedule or another approved request");
          }
          const permissionCode = genPermissionCode(current.request_date);
          await c.query(
            `UPDATE room_use_requests
             SET status = 'APPROVED', permission_code = $2, custodian_id = $3, custodian_remark = $4, decided_at = $5
             WHERE id = $1`,
            [id, permissionCode, actor.id, remark, now],
          );
          // First approved request wins: auto-reject overlapping pending requests for the same lab & date.
          const autoRej = await c.query<{ id: string }>(
            `UPDATE room_use_requests
             SET status = 'REJECTED',
                 custodian_id = $5,
                 custodian_remark = 'Slot approved for another request',
                 decided_at = $6
             WHERE id <> $1
               AND lab_id = $2
               AND request_date = $3::date
               AND status IN ('PENDING_ENDORSEMENT', 'PENDING_CUSTODIAN_APPROVAL')
               AND start_time < $4::time
               AND end_time > $7::time
             RETURNING id`,
            [id, current.lab_id, current.request_date, current.end_time, actor.id, now, current.start_time],
          );
          autoRejectedIds = autoRej.rows.map((r) => r.id);
        }

        const view = (await c.query<RoomUseRequest>(`${SELECT_REQUEST} WHERE r.id = $1`, [id])).rows[0];
        await recordAudit(c, actor, {
          action: "ROOM_REQUEST_REVIEWED",
          target_type: "room_use_request",
          target_id: id,
          target_label: `${view.room_name} ${view.request_date} ${view.start_time}-${view.end_time}`,
          details: {
            from_status: current.status,
            to_status: view.status,
            ...(autoRejectedIds.length ? { auto_rejected_ids: autoRejectedIds } : {}),
          },
        });
        return ok(view);
      });
    },

    async cancel(actor: Principal, id: string): R<RoomUseRequest> {
      if (actor.role === "ADMIN") return fail("FORBIDDEN", "your role cannot do this");
      return tx(db, async (c) => {
        const current = (
          await c.query<{
            id: string;
            requester_id: string;
            status: RoomRequestStatus;
            before_start: boolean;
          }>(
            `SELECT id, requester_id, status,
                    ($2::timestamptz < ((request_date + start_time) AT TIME ZONE $3)) AS before_start
             FROM room_use_requests WHERE id = $1 FOR UPDATE`,
            [id, clock.now(), labTz],
          )
        ).rows[0];
        if (!current) return fail("NOT_FOUND", "room use request not found");
        if (current.requester_id !== actor.id) return fail("FORBIDDEN", "only the requester can cancel this request");
        if (current.status === "REJECTED" || current.status === "CANCELLED") {
          return fail("INVALID_STATE", `cannot cancel a ${current.status} request`);
        }
        if (!current.before_start) {
          return fail("SLOT_ALREADY_STARTED", "cannot cancel a request after the slot has started");
        }

        await c.query(
          "UPDATE room_use_requests SET status = 'CANCELLED', cancelled_at = $2 WHERE id = $1",
          [id, clock.now()],
        );
        const view = (await c.query<RoomUseRequest>(`${SELECT_REQUEST} WHERE r.id = $1`, [id])).rows[0];
        await recordAudit(c, actor, {
          action: "ROOM_REQUEST_CANCELLED",
          target_type: "room_use_request",
          target_id: id,
          target_label: `${view.room_name} ${view.request_date} ${view.start_time}-${view.end_time}`,
          details: { from_status: current.status, to_status: view.status },
        });
        return ok(view);
      });
    },
  };
}
