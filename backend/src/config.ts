export interface Config {
  nodeEnv: string;
  port: number;
  host: string;
  databaseUrl: string;
  mqttUrl: string;
  mqttClientId: string;
  mqttUsername?: string;
  mqttPassword?: string;
  jwtSecret: string;
  rfidHmacSecret: string;
  kioskSecret: string;
  labTz: string;
  corsOrigins: string[];
  gitSha: string;
}

const REQUIRED_IN_PRODUCTION = ["DATABASE_URL", "JWT_SECRET", "RFID_HMAC_SECRET", "KIOSK_SECRET"] as const;

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const prod = env.NODE_ENV === "production";
  if (prod) {
    const missing = REQUIRED_IN_PRODUCTION.filter((k) => !env[k]);
    if (missing.length) throw new Error(`missing env in production: ${missing.join(", ")}`);
  }
  return {
    nodeEnv: env.NODE_ENV ?? "development",
    port: Number(env.PORT ?? 3000),
    host: env.HOST ?? "0.0.0.0",
    databaseUrl: env.DATABASE_URL ?? "postgres://smartlab:smartlab@localhost:5432/smartlab",
    mqttUrl: env.MQTT_URL ?? "mqtt://localhost:1883",
    mqttClientId: env.MQTT_CLIENT_ID ?? "smartlab-backend",
    mqttUsername: env.MQTT_USERNAME,
    mqttPassword: env.MQTT_PASSWORD,
    jwtSecret: env.JWT_SECRET ?? "dev-jwt-secret-change-me",
    rfidHmacSecret: env.RFID_HMAC_SECRET ?? "dev-rfid-secret-change-me",
    kioskSecret: env.KIOSK_SECRET ?? "dev-kiosk-secret",
    labTz: env.LAB_TZ ?? "Asia/Manila",
    corsOrigins: (env.CORS_ORIGINS ?? "http://localhost:5173").split(",").map((s) => s.trim()).filter(Boolean),
    gitSha: env.GIT_SHA ?? "dev",
  };
}
