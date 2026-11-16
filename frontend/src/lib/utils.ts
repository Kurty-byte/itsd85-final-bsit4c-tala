export { cn } from "cn"

// ?demo=1 turns demo tools on for this tab; ?demo=0 turns them off.
export const isDemo = (): boolean => {
  try {
    const q = new URLSearchParams(location.search).get('demo');
    if (q !== null) sessionStorage.setItem('smartlab_demo', q === '1' ? '1' : '0');
    return sessionStorage.getItem('smartlab_demo') === '1';
  } catch { return new URLSearchParams(location.search).get('demo') === '1'; }
};

const FLAG_LABELS: Record<string, string> = {
  RAPID_CADENCE_PROXY: 'Cards tapped too fast (possible proxy)',
  GEOFENCE_CLAIM_EXCEEDED: 'Claimed seat outside lab area',
  GEOFENCE_TIMEOUT_EXCEEDED: 'Timed out from outside lab area',
  GRACE_TIMEOUT_EXPIRED: 'Did not confirm time-out within 30 minutes',
  UNCLAIMED_SEAT_EXIT: 'Left without claiming a PC',
  NOT_ON_ROSTER: 'Not on the class roster',
  UNVERIFIED_SESSION: 'Left without confirming time-out',
};
export const flagReasonLabel = (reason?: string | null): string =>
  reason ? (FLAG_LABELS[reason] ?? reason) : FLAG_LABELS.UNVERIFIED_SESSION;
