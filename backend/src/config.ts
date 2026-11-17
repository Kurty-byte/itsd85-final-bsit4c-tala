export interface Config {
  nodeEnv: string;
  port: number;
  host: string;
  mqttUrl: string;
  mqttClientId: string;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  return {
    nodeEnv: env.NODE_ENV ?? "development",
    port: Number(env.PORT ?? 3000),
    host: env.HOST ?? "0.0.0.0",
    mqttUrl: env.MQTT_URL ?? "mqtt://localhost:1883",
    mqttClientId: env.MQTT_CLIENT_ID ?? "smartlab-backend",
  };
}
