import type { Clock } from "../shared/clock.js";
import type { Result } from "../shared/result.js";
import { maskUid, normalizeUid } from "../identity/rfid.js";
import type { ScanStore } from "./store.js";
import type { Logger, Scan } from "./types.js";

export interface TapDeps {
  store: ScanStore;
  clock: Clock;
  log: Logger;
}

export interface TapInput {
  deviceId: string;
  rawUid: unknown;
}

export function tap({ store, clock, log }: TapDeps, { deviceId, rawUid }: TapInput): Result<Scan, "invalid_uid"> {
  const uid = normalizeUid(rawUid);
  if (!uid) return { ok: false, error: "invalid_uid" };

  const scan: Scan = { deviceId, uid, receivedAt: clock.now().toISOString() };
  store.add(scan);
  log.info({ deviceId, uid: maskUid(uid) }, "card scanned");
  return { ok: true, value: scan };
}
