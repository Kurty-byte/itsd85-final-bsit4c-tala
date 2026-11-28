import type { Clock } from "./clock.js";

export interface SystemStatus {
  readonly startedAt: Date;
  readonly lastTickAt: Date | null;
  readonly mqttConnected: boolean;
  markTick(at: Date): void;
  setMqtt(connected: boolean): void;
}

export function createSystemStatus(clock: Clock): SystemStatus {
  const startedAt = clock.now();
  let lastTickAt: Date | null = null;
  let mqttConnected = false;
  return {
    get startedAt() {
      return startedAt;
    },
    get lastTickAt() {
      return lastTickAt;
    },
    get mqttConnected() {
      return mqttConnected;
    },
    markTick(at: Date) {
      lastTickAt = at;
    },
    setMqtt(connected: boolean) {
      mqttConnected = connected;
    },
  };
}
