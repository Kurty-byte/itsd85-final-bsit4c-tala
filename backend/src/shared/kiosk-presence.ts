export interface KioskPresenceEntry {
  online: boolean;
  offlineQueueCount: number | null;
  lastSeenAt: Date | null;
}

/** In-memory live kiosk presence store updated by MQTT /status heartbeats and LWT. */
export interface KioskPresence {
  get(kioskId: string): KioskPresenceEntry | undefined;
  update(kioskId: string, patch: { online: boolean; offlineQueueCount?: number | null; seenAt?: Date }): KioskPresenceEntry;
  clear(kioskId: string): void;
}

export function createKioskPresence(): KioskPresence {
  const map = new Map<string, KioskPresenceEntry>();
  return {
    get: (kioskId) => map.get(kioskId),
    update(kioskId, patch) {
      const prev = map.get(kioskId);
      const next: KioskPresenceEntry = {
        online: patch.online,
        offlineQueueCount: patch.offlineQueueCount !== undefined ? patch.offlineQueueCount : (prev?.offlineQueueCount ?? null),
        lastSeenAt: patch.seenAt ?? prev?.lastSeenAt ?? null,
      };
      map.set(kioskId, next);
      return next;
    },
    clear: (kioskId) => void map.delete(kioskId),
  };
}
