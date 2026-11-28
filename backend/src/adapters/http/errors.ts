import type { FastifyError, FastifyInstance, FastifyReply } from "fastify";
import type { Failure, Result } from "../../shared/result.js";

const STATUS: Record<string, number> = {
  BAD_REQUEST: 400,

  UNAUTHENTICATED: 401,
  INVALID_CREDENTIALS: 401,

  FORBIDDEN: 403,
  PASSWORD_CHANGE_REQUIRED: 403,

  NOT_FOUND: 404,
  INVALID_QR: 404,

  EMAIL_TAKEN: 409,
  STUDENT_ID_TAKEN: 409,
  CARD_TAKEN: 409,
  KIOSK_TAKEN: 409,
  KIOSK_EXISTS: 409,
  KIOSK_ASSIGNED: 409,
  ROOM_NAME_TAKEN: 409,
  PC_NUMBER_TAKEN: 409,
  HAS_HISTORY: 409,
  LAST_ADMIN: 409,
  SELF_LOCKOUT: 409,
  LAB_HAS_SCHEDULES: 409,
  WORKSTATION_IN_USE: 409,
  WORKSTATION_UNAVAILABLE: 409,
  INVALID_STATE: 409,
  OUTSIDE_CLASS_WINDOW: 409,
  LAB_INACTIVE: 409,
  ALREADY_IN_SESSION: 409,
  NO_CARD: 409,
  CONFLICT: 409,
  SUBJECT_TAKEN: 409,
  SECTION_TAKEN: 409,
  SEMESTER_TAKEN: 409,
  ACTIVE_SESSIONS_EXIST: 409,
  SCHEDULE_ARCHIVED: 409,
  IN_USE: 409,
  SLOT_CONFLICT: 409,
  SLOT_ALREADY_STARTED: 409,
  BACKUP_IN_PROGRESS: 409,
  BACKUP_DISABLED: 409,

  BACKUP_FAILED: 500,

  OUT_OF_GEOFENCE: 422,
  NOT_A_STUDENT: 422,
  NOT_PERMITTED: 422,
  NOT_ON_ROSTER: 422,
  INVALID_UID: 422,
  WEAK_PASSWORD: 422,
  SCHEDULE_OVERLAP: 422,
  INVALID_ROSTER: 422,
  IMPORT_INVALID: 422,
  VALIDATION_ERROR: 422,
  BULK_FAILED: 422,
};

/** `{ error: { code, message, ...details } }` for every non-2xx response. */
export function sendFailure(reply: FastifyReply, f: Failure) {
  const status = STATUS[f.code];
  if (!status) reply.log.error({ code: f.code }, "failure code has no HTTP status");
  return reply.code(status ?? 500).send({ error: { code: f.code, message: f.message, ...f.details } });
}

/** Sends a Result: the value on success, the mapped error otherwise. */
export function respond<T>(reply: FastifyReply, r: Result<T, Failure>, okStatus = 200) {
  return r.ok ? reply.code(okStatus).send(r.value) : sendFailure(reply, r.error);
}

/** One error envelope for schema errors, framework errors (404, 429) and unexpected throws. */
export function installErrorHandler(app: FastifyInstance) {
  app.setErrorHandler((err: FastifyError, req, reply) => {
    if (err.validation) return reply.code(400).send({ error: { code: "BAD_REQUEST", message: err.message } });
    const status = err.statusCode ?? 500;
    if (status >= 500) {
      req.log.error({ err }, "unhandled error");
      return reply.code(500).send({ error: { code: "INTERNAL", message: "internal server error" } });
    }
    return reply.code(status).send({ error: { code: status === 429 ? "RATE_LIMITED" : (err.code ?? "ERROR"), message: err.message } });
  });
  app.setNotFoundHandler((_req, reply) => reply.code(404).send({ error: { code: "NOT_FOUND", message: "route not found" } }));
}
