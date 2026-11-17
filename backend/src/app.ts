import Fastify from "fastify";
import { mqttPlugin } from "./adapters/mqtt/plugin.js";
import { devRoutes } from "./adapters/http/routes/dev.js";
import { healthRoutes } from "./adapters/http/routes/health.js";
import { createAttendance } from "./attendance/index.js";
import { loadConfig, type Config } from "./config.js";
import { systemClock, type Clock } from "./shared/clock.js";

export interface BuildAppOptions {
  config?: Config;
  clock?: Clock;
  logger?: boolean;
  mqtt?: boolean; // false in tests: no broker connection
}

export async function buildApp(opts: BuildAppOptions = {}) {
  const config = opts.config ?? loadConfig();
  const app = Fastify({ logger: opts.logger ?? true });
  const attendance = createAttendance({ clock: opts.clock ?? systemClock, log: app.log });

  await app.register(healthRoutes);
  if (config.nodeEnv !== "production") await app.register(devRoutes, { attendance });
  if (opts.mqtt !== false) {
    await app.register(mqttPlugin, { url: config.mqttUrl, clientId: config.mqttClientId, attendance });
  }
  return app;
}
