import swagger, { type SwaggerTransformObject } from "@fastify/swagger";
import swaggerUi from "@fastify/swagger-ui";
import fp from "fastify-plugin";

interface RouteMeta {
  summary: string;
  roles: string;
  auth?: "bearer" | "kiosk" | "public";
  successStatus?: 200 | 201 | 204;
  successExample?: unknown;
  requestExample?: unknown;
  errors?: (400 | 401 | 403 | 404 | 409 | 422 | 429 | 500 | 503)[];
}

const ERR_EXAMPLE: Record<number, { description: string; example: unknown }> = {
  400: {
    description: "Invalid input / schema validation failed",
    example: { error: { code: "VALIDATION_ERROR", message: "body/email must match format \"email\"", details: [{ field: "email", message: "must match format \"email\"" }] } },
  },
  401: {
    description: "Missing, invalid, or expired credentials",
    example: { error: { code: "UNAUTHENTICATED", message: "missing, invalid or expired token" } },
  },
  403: {
    description: "Authenticated user lacks required role or ownership",
    example: { error: { code: "FORBIDDEN", message: "your role cannot do this" } },
  },
  404: {
    description: "Resource not found",
    example: { error: { code: "NOT_FOUND", message: "resource not found" } },
  },
  409: {
    description: "State or uniqueness conflict",
    example: { error: { code: "CONFLICT", message: "duplicate or invalid state transition" } },
  },
  422: {
    description: "Business-rule validation failed",
    example: { error: { code: "OUT_OF_GEOFENCE", message: "you are too far from the laboratory", distance_m: 84.5 } },
  },
  429: {
    description: "Rate limit exceeded",
    example: { error: { code: "RATE_LIMITED", message: "Rate limit exceeded, retry in 1 minute" } },
  },
  500: {
    description: "Unexpected server error",
    example: { error: { code: "INTERNAL", message: "internal server error" } },
  },
  503: {
    description: "Service degraded (database unreachable)",
    example: { status: "degraded", version: "dev", commit: "dev", db: "down" },
  },
};

const ROUTE_META: Record<string, RouteMeta> = {
  "GET /api/health": {
    summary: "Service and database health check",
    roles: "Public",
    auth: "public",
    successStatus: 200,
    successExample: { status: "ok", version: "a1b2c3d", commit: "a1b2c3d", db: "up" },
    errors: [503],
  },
  "POST /api/v1/auth/login": {
    summary: "Authenticate with university email and password (rate-limited: 10/min)",
    roles: "Public",
    auth: "public",
    requestExample: { email: "instructor@tala.test", password: "password123" },
    successExample: { token: "eyJhbGciOiJIUzI1NiIs...", user: { id: "uuid", full_name: "Prof. Gil", email: "instructor@tala.test", role: "INSTRUCTOR" } },
    errors: [400, 401, 429, 500],
  },
  "GET /api/v1/auth/me": {
    summary: "Return the authenticated user's profile",
    roles: "STUDENT, INSTRUCTOR, CUSTODIAN, ADMIN",
    successExample: { id: "uuid", full_name: "Ana Reyes", email: "student1@tala.test", role: "STUDENT", must_change_password: false },
    errors: [401, 500],
  },
  "POST /api/v1/auth/change-password": {
    summary: "Change current or temporary password",
    roles: "STUDENT, INSTRUCTOR, CUSTODIAN, ADMIN",
    successStatus: 204,
    requestExample: { current_password: "temp-password", new_password: "NewSecurePassword1" },
    errors: [400, 401, 422, 500],
  },
  "GET /api/v1/students": {
    summary: "Search active student directory (paginated)",
    roles: "INSTRUCTOR, CUSTODIAN",
    successExample: { items: [], total: 0, data: [], meta: { page: 1, limit: 50, total: 0, total_pages: 0 } },
    errors: [400, 401, 403, 500],
  },
  "POST /api/v1/students/resolve": {
    summary: "Resolve student IDs, emails, or CSV rows to active student accounts",
    roles: "INSTRUCTOR, CUSTODIAN",
    requestExample: { identifiers: ["2024-0001", "student1@tala.test"] },
    successExample: { matched: [], skipped_inactive: [], failed_not_found: [] },
    errors: [400, 401, 403, 500],
  },
  "GET /api/v1/users": {
    summary: "List role-scoped users with search, filters, sorting, and pagination",
    roles: "CUSTODIAN (students/instructors), ADMIN (admins/custodians)",
    successExample: { items: [], total: 0, data: [], meta: { page: 1, limit: 50, total: 0, total_pages: 0 } },
    errors: [400, 401, 403, 500],
  },
  "GET /api/v1/users/:id": {
    summary: "Get a single user by ID (role-scoped)",
    roles: "CUSTODIAN, ADMIN",
    successExample: { id: "uuid", full_name: "Ana Reyes", email: "student1@tala.test", role: "STUDENT" },
    errors: [400, 401, 403, 404, 500],
  },
  "POST /api/v1/users": {
    summary: "Create a user account with a generated temporary password",
    roles: "CUSTODIAN, ADMIN",
    successStatus: 201,
    requestExample: { f_name: "Ana", l_name: "Reyes", email: "ana.reyes@tala.test", role: "STUDENT", student_id: "2024-0001" },
    successExample: { user: { id: "uuid", full_name: "Ana Reyes", role: "STUDENT" }, temporary_password: "generated-temp-password" },
    errors: [400, 401, 403, 409, 422, 500],
  },
  "PATCH /api/v1/users/:id": {
    summary: "Update user profile fields, sections, or active status",
    roles: "CUSTODIAN, ADMIN",
    requestExample: { is_active: true },
    errors: [400, 401, 403, 404, 409, 422, 500],
  },
  "DELETE /api/v1/users/:id": {
    summary: "Delete a user with no history (returns 409 if history exists)",
    roles: "CUSTODIAN, ADMIN",
    successStatus: 204,
    errors: [400, 401, 403, 404, 409, 500],
  },
  "POST /api/v1/users/bulk": {
    summary: "Bulk activate, deactivate, delete users, or bind/replace/unbind student sections",
    roles: "CUSTODIAN",
    requestExample: { action: "deactivate", ids: ["00000000-0000-0000-0000-000000000001"] },
    successExample: { count: 1 },
    errors: [400, 401, 403, 422, 500],
  },
  "POST /api/v1/users/import": {
    summary: "All-or-nothing CSV import of students or instructors",
    roles: "CUSTODIAN",
    successStatus: 201,
    successExample: { created: [] },
    errors: [400, 401, 403, 422, 500],
  },
  "POST /api/v1/users/:id/rfid": {
    summary: "Bind an RFID card UID (stored only as HMAC-SHA256 hash) to a student",
    roles: "CUSTODIAN",
    requestExample: { rfid_uid: "04A1B2C3" },
    errors: [400, 401, 403, 404, 409, 422, 500],
  },
  "DELETE /api/v1/users/:id/rfid": {
    summary: "Unbind a student's RFID card",
    roles: "CUSTODIAN",
    errors: [400, 401, 403, 404, 409, 500],
  },
  "POST /api/v1/users/:id/rfid/block": {
    summary: "Block a lost/stolen RFID card",
    roles: "CUSTODIAN",
    errors: [400, 401, 403, 404, 409, 500],
  },
  "DELETE /api/v1/users/:id/rfid/block": {
    summary: "Unblock a student's RFID card",
    roles: "CUSTODIAN",
    errors: [400, 401, 403, 404, 409, 500],
  },
  "POST /api/v1/users/:id/reset-password": {
    summary: "Reset a user's password to a new temporary password",
    roles: "CUSTODIAN, ADMIN",
    successExample: { temporary_password: "generated-temp-password" },
    errors: [400, 401, 403, 404, 500],
  },
  "GET /api/v1/laboratories": {
    summary: "List laboratories with assigned kiosk presence",
    roles: "CUSTODIAN",
    errors: [401, 403, 500],
  },
  "GET /api/v1/laboratories/geofence": {
    summary: "List active laboratory coordinates and geofence radii (without kiosk IDs)",
    roles: "STUDENT, INSTRUCTOR, CUSTODIAN",
    errors: [401, 403, 500],
  },
  "GET /api/v1/laboratories/:id": {
    summary: "Get a single laboratory by ID",
    roles: "CUSTODIAN",
    errors: [400, 401, 403, 404, 500],
  },
  "POST /api/v1/laboratories": {
    summary: "Create a laboratory with geofence coordinates and optional kiosk assignment",
    roles: "CUSTODIAN",
    successStatus: 201,
    requestExample: { room_name: "Lab 25", location_lat: 7.8596, location_lng: 125.0515, geofence_radius_m: 50, kiosk_id: "kiosk-lab25" },
    errors: [400, 401, 403, 409, 422, 500],
  },
  "PATCH /api/v1/laboratories/:id": {
    summary: "Update laboratory details, geofence, or kiosk assignment",
    roles: "CUSTODIAN",
    errors: [400, 401, 403, 404, 409, 422, 500],
  },
  "DELETE /api/v1/laboratories/:id": {
    summary: "Delete a laboratory with no schedules or workstations in use",
    roles: "CUSTODIAN",
    successStatus: 204,
    errors: [400, 401, 403, 404, 409, 500],
  },
  "GET /api/v1/workstations": {
    summary: "List workstations (paginated; qr_token scoped by role)",
    roles: "STUDENT, INSTRUCTOR, CUSTODIAN",
    errors: [400, 401, 403, 500],
  },
  "GET /api/v1/workstations/:id": {
    summary: "Get a single workstation by ID (qr_token scoped by role)",
    roles: "STUDENT, INSTRUCTOR, CUSTODIAN",
    errors: [400, 401, 403, 404, 500],
  },
  "POST /api/v1/workstations": {
    summary: "Create a workstation with a generated QR token",
    roles: "CUSTODIAN",
    successStatus: 201,
    requestExample: { lab_id: "00000000-0000-0000-0000-000000000001", pc_number: 1 },
    errors: [400, 401, 403, 404, 409, 500],
  },
  "PATCH /api/v1/workstations/:id": {
    summary: "Toggle workstation maintenance status, rename PC number, or rotate QR token",
    roles: "CUSTODIAN",
    requestExample: { status: "MAINTENANCE" },
    errors: [400, 401, 403, 404, 409, 500],
  },
  "DELETE /api/v1/workstations/:id": {
    summary: "Delete a workstation with no session history",
    roles: "CUSTODIAN",
    successStatus: 204,
    errors: [400, 401, 403, 404, 409, 500],
  },
  "GET /api/v1/attendance-sessions": {
    summary: "List attendance sessions (role-scoped, paginated) or export CSV (?export=csv)",
    roles: "STUDENT, INSTRUCTOR, CUSTODIAN",
    errors: [400, 401, 403, 500],
  },
  "GET /api/v1/attendance-sessions/:id": {
    summary: "Get a single attendance session by ID (role- and ownership-scoped)",
    roles: "STUDENT, INSTRUCTOR, CUSTODIAN",
    errors: [400, 401, 403, 404, 500],
  },
  "POST /api/v1/attendance-sessions/manual": {
    summary: "1-step manual check-in fallback with optional PC assignment",
    roles: "INSTRUCTOR, CUSTODIAN",
    successStatus: 201,
    requestExample: { schedule_id: "00000000-0000-0000-0000-000000000001", user_id: "00000000-0000-0000-0000-000000000002" },
    errors: [400, 401, 403, 404, 409, 422, 500],
  },
  "PATCH /api/v1/attendance-sessions/:id": {
    summary: "Perform session action: claim_seat, remote_timeout, instructor_review, set_result, manual_seat, manual_checkout, or reassign_pc",
    roles: "STUDENT (claim_seat, remote_timeout), INSTRUCTOR (review, set_result, fallbacks), CUSTODIAN (review, fallbacks)",
    requestExample: { action: "claim_seat", qr_token: "token-pc-1", lat: 7.8596, lng: 125.0515, accuracy_m: 12.5 },
    errors: [400, 401, 403, 404, 409, 422, 500],
  },
  "POST /api/v1/iot/telemetry": {
    summary: "Ingest offline LittleFS scan batch or live simulated RFID taps from an ESP32 kiosk",
    roles: "Edge Kiosk (X-Kiosk-Secret)",
    auth: "kiosk",
    requestExample: { kiosk_id: "kiosk-lab25", is_offline_batch: true, scans: [{ rfid_uid: "04A1B2C3", recorded_at_ms: 1794787200000 }] },
    successExample: { results: [{ status: "CHECKED_IN", student_name: "Reyes, A.", lcd_line_1: "CHECKED IN", lcd_line_2: "Reyes, A.", beep_pattern: "SHORT_DOUBLE" }] },
    errors: [400, 401, 500],
  },
  "GET /api/v1/iot/live": {
    summary: "WebSocket live telemetry stream (SESSION_UPDATED, WORKSTATION_UPDATED, KIOSK_STATUS_UPDATED, ENROLL_LISTEN)",
    roles: "INSTRUCTOR, CUSTODIAN",
    errors: [401, 403],
  },
  "GET /api/v1/admin/system": {
    summary: "Live system health snapshot (DB latency, MQTT, ticker, WebSocket count, kiosks, backups)",
    roles: "ADMIN",
    errors: [401, 403, 500],
  },
  "GET /api/v1/admin/audit-logs": {
    summary: "List or export (?export=csv) append-only audit log entries",
    roles: "ADMIN",
    errors: [400, 401, 403, 500],
  },
  "GET /api/v1/admin/backups": {
    summary: "List encrypted database backups and backup scheduler status",
    roles: "ADMIN",
    errors: [401, 403, 500],
  },
  "POST /api/v1/admin/backups": {
    summary: "Trigger an immediate encrypted manual database backup",
    roles: "ADMIN",
    successStatus: 201,
    errors: [401, 403, 409, 500],
  },
};

function tagFor(url: string): string {
  if (url.startsWith("/api/health")) return "Health";
  if (url.startsWith("/api/v1/auth")) return "Auth";
  if (url.startsWith("/api/v1/users") || url.startsWith("/api/v1/students")) return "Users & Students";
  if (url.startsWith("/api/v1/enrollment-batches")) return "Enrollment Batches";
  if (url.startsWith("/api/v1/kiosks")) return "Kiosks";
  if (url.startsWith("/api/v1/laboratories")) return "Laboratories";
  if (url.startsWith("/api/v1/workstations")) return "Workstations";
  if (url.startsWith("/api/v1/semesters")) return "Semesters";
  if (url.startsWith("/api/v1/subjects") || url.startsWith("/api/v1/sections")) return "Catalog";
  if (url.startsWith("/api/v1/class-schedules")) return "Class Schedules";
  if (url.startsWith("/api/v1/room-use-requests")) return "Room Use Requests";
  if (url.startsWith("/api/v1/attendance-sessions") || url.startsWith("/api/v1/me/")) return "Attendance Sessions";
  if (url.startsWith("/api/v1/iot")) return "IoT Telemetry & Live";
  if (url.startsWith("/api/v1/admin")) return "Admin";
  return "General";
}

function defaultRolesFor(url: string): string {
  if (url.startsWith("/api/v1/admin") || url.startsWith("/api/v1/semesters/advance")) return "ADMIN";
  if (url.startsWith("/api/v1/me/")) return "STUDENT";
  if (url.startsWith("/api/v1/room-use-requests")) return "STUDENT, INSTRUCTOR, CUSTODIAN";
  if (url.startsWith("/api/v1/class-schedules")) return "CUSTODIAN, INSTRUCTOR";
  if (url.startsWith("/api/v1/semesters")) return "CUSTODIAN, INSTRUCTOR, ADMIN";
  return "CUSTODIAN";
}

function defaultSuccessStatus(method: string): 200 | 201 | 204 {
  if (method === "POST") return 201;
  if (method === "DELETE") return 204;
  return 200;
}

export const openapiPlugin = fp<{ version: string }>(async (app, { version }) => {
  await app.register(swagger, {
    openapi: {
      openapi: "3.0.3",
      info: {
        title: "Tala REST API",
        version,
        description:
          "IoT-Enabled RFID Laboratory Attendance, Workstation Seat-Mapping, and Attendance Enforcement System. " +
          "All dates are returned in ISO 8601 UTC; errors use a consistent `{ error: { code, message, details? } }` JSON envelope.",
      },
      components: {
        securitySchemes: {
          bearerAuth: {
            type: "http",
            scheme: "bearer",
            bearerFormat: "JWT",
            description: "JWT issued by POST /api/v1/auth/login (HS256, 12h TTL).",
          },
          kioskSecret: {
            type: "apiKey",
            in: "header",
            name: "X-Kiosk-Secret",
            description: "Shared secret for ESP32 kiosk LAN telemetry uploads.",
          },
        },
      },
    },
    transformObject: ((doc) => {
      if (!("openapiObject" in doc)) return doc.swaggerObject;
      const openapiObject = doc.openapiObject;
      const paths = (openapiObject.paths ?? {}) as Record<string, Record<string, Record<string, unknown>>>;
      for (const [oasPath, methods] of Object.entries(paths)) {
        const fastifyPath = oasPath.replace(/\{([^}]+)\}/g, ":$1");
        for (const [m, op] of Object.entries(methods)) {
          const method = m.toUpperCase();
          if (!["GET", "POST", "PUT", "PATCH", "DELETE"].includes(method)) continue;
          const key = `${method} ${fastifyPath}`;
          const meta = ROUTE_META[key];
          const roles = meta?.roles ?? defaultRolesFor(fastifyPath);
          const auth = meta?.auth ?? "bearer";
          const okCode = meta?.successStatus ?? defaultSuccessStatus(method);

          op.tags = [tagFor(fastifyPath)];
          op.summary = meta?.summary ?? `${method} ${oasPath}`;
          op.description = `**Required role:** ${roles}`;
          op.security = auth === "public" ? [] : auth === "kiosk" ? [{ kioskSecret: [] }] : [{ bearerAuth: [] }];

          if (meta?.requestExample && op.requestBody && typeof op.requestBody === "object") {
            const rb = op.requestBody as { content?: Record<string, Record<string, unknown>> };
            if (rb.content?.["application/json"]) {
              rb.content["application/json"].example = meta.requestExample;
            }
          }

          const responses: Record<string, unknown> = {};
          responses[String(okCode)] =
            okCode === 204
              ? { description: "Success (No Content)" }
              : {
                  description: okCode === 201 ? "Created (includes Location header)" : "Success",
                  content: {
                    "application/json": {
                      schema: { type: "object" },
                      ...(meta?.successExample !== undefined ? { example: meta.successExample } : {}),
                    },
                  },
                };

          const errCodes = meta?.errors ?? (auth === "public" ? [400, 500] : [400, 401, 403, 404, 500]);
          for (const code of errCodes) {
            const info = ERR_EXAMPLE[code];
            responses[String(code)] = {
              description: info.description,
              content: {
                "application/json": {
                  schema: { type: "object" },
                  example: info.example,
                },
              },
            };
          }
          op.responses = responses;
        }
      }
      return openapiObject;
    }) satisfies SwaggerTransformObject,
  });

  await app.register(swaggerUi, {
    routePrefix: "/api/docs",
    uiConfig: {
      docExpansion: "list",
      deepLinking: true,
      persistAuthorization: true,
    },
  });
});
