import cors from "@fastify/cors";
import rateLimit from "@fastify/rate-limit";
import Fastify, { type FastifyInstance } from "fastify";
import { authPlugin } from "./adapters/http/auth-plugin.js";
import { installErrorHandler } from "./adapters/http/errors.js";
import type { Services } from "./adapters/http/deps.js";
import { adminRoutes } from "./adapters/http/routes/admin.js";
import { attendanceSessionRoutes } from "./adapters/http/routes/attendance-sessions.js";
import { authRoutes } from "./adapters/http/routes/auth.js";
import { catalogRoutes } from "./adapters/http/routes/catalog.js";
import { classScheduleRoutes } from "./adapters/http/routes/class-schedules.js";
import { healthRoutes } from "./adapters/http/routes/health.js";
import { iotRoutes } from "./adapters/http/routes/iot.js";
import { kioskRoutes } from "./adapters/http/routes/kiosks.js";
import { laboratoryRoutes } from "./adapters/http/routes/laboratories.js";
import { enrollmentBatchRoutes } from "./adapters/http/routes/enrollment-batches.js";
import { roomUseRequestRoutes } from "./adapters/http/routes/room-use-requests.js";
import { semesterRoutes } from "./adapters/http/routes/semesters.js";
import { userRoutes } from "./adapters/http/routes/users.js";
import { workstationRoutes } from "./adapters/http/routes/workstations.js";
import { backupSchedulerPlugin } from "./adapters/backup-scheduler/plugin.js";
import { mqttPlugin } from "./adapters/mqtt/plugin.js";
import { tickerPlugin } from "./adapters/ticker/plugin.js";
import { createHub, wsPlugin, type Hub } from "./adapters/ws/plugin.js";
import { createAttendance } from "./attendance/index.js";
import { createAudit } from "./audit/index.js";
import { createBackups } from "./backup/index.js";
import { loadConfig, type Config } from "./config.js";
import { createPool, type Db } from "./db/pool.js";
import { createFacilities } from "./facilities/index.js";
import { createIdentity } from "./identity/index.js";
import { systemClock, type Clock } from "./shared/clock.js";
import type { Events } from "./shared/events.js";
import { createKioskPresence } from "./shared/kiosk-presence.js";
import { createSystemStatus, type SystemStatus } from "./shared/system-status.js";

export interface BuildAppOptions {
  config?: Config;
  /** Injected in tests; when omitted a pool is created from config and closed with the app. */
  db?: Db;
  clock?: Clock;
  /** Replaces the WebSocket hub as the modules' event sink (tests record events). */
  events?: Events;
  logger?: boolean;
  /** Tests pass their own hub to drive kiosk enrollment without a broker. */
  hub?: Hub;
  /** Tests pass their own status tracker to drive ticker/MQTT liveness without a broker. */
  status?: SystemStatus;
  /** Hook called right after Fastify() and before any route plugin registers (used by route-coverage tests). */
  beforeRoutes?: (app: FastifyInstance) => void;
  mqtt?: boolean; // false in tests: no broker connection
  ticker?: boolean; // false in tests: drive attendance.tick() by hand
  backupScheduler?: boolean; // false in tests: no nightly pg_dump; only runs when a backup key is configured
}

export async function buildApp(opts: BuildAppOptions = {}) {
  const config = opts.config ?? loadConfig();
  const clock = opts.clock ?? systemClock;
  const app = Fastify({ logger: opts.logger ?? true });
  opts.beforeRoutes?.(app);

  const db = opts.db ?? createPool(config.databaseUrl);
  // Registered first so it runs last on close: workers must stop before the pool goes away.
  if (!opts.db) app.addHook("onClose", async () => db.end());

  const presence = createKioskPresence();
  const status = opts.status ?? createSystemStatus(clock);
  const hub = opts.hub ?? createHub({ clock, isKnownKiosk: (id) => facilities.kiosks.exists(id) });
  const events = opts.events ?? hub.events;
  const audit = createAudit(db);
  const identity = createIdentity({ db, rfidSecret: config.rfidHmacSecret });
  const facilities = createFacilities({ db, events, presence, clock, labTz: config.labTz });
  const attendance = createAttendance({ db, clock, events, log: app.log, rfidSecret: config.rfidHmacSecret, labTz: config.labTz });
  const backups = createBackups({ db, databaseUrl: config.databaseUrl, dir: config.backupDir, key: config.backupKey, labTz: config.labTz, clock, pgBinDir: config.pgBinDir });
  const services: Services = { config, db, clock, attendance, identity, facilities, audit, backups, status, clientCount: () => hub.clientCount() };

  installErrorHandler(app);
  await app.register(cors, { origin: config.corsOrigins, methods: ['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE'] });
  await app.register(rateLimit, { global: false });
  await app.register(authPlugin, { services });

  await app.register(healthRoutes, { db, commit: config.gitSha });
  for (const routes of [authRoutes, userRoutes, enrollmentBatchRoutes, kioskRoutes, laboratoryRoutes, semesterRoutes, workstationRoutes, classScheduleRoutes, catalogRoutes, roomUseRequestRoutes, attendanceSessionRoutes, iotRoutes, adminRoutes]) {
    await app.register(routes, { services });
  }
  await app.register(wsPlugin, { hub });

  if (opts.mqtt !== false) {
    await app.register(mqttPlugin, {
      url: config.mqttUrl,
      clientId: config.mqttClientId,
      username: config.mqttUsername,
      password: config.mqttPassword,
      attendance,
      identity,
      hub,
      presence,
      status,
      upsertKiosk: (kioskId) => facilities.kiosks.upsertFromHeartbeat(kioskId),
      kioskIds: () => facilities.kiosks.allIds(),
    });
  }
  if (opts.ticker !== false) await app.register(tickerPlugin, { attendance, clock, status });
  if (opts.backupScheduler !== false && backups.enabled) await app.register(backupSchedulerPlugin, { backups, clock });
  return app;
}
