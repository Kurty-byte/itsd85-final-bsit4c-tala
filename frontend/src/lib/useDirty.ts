import { useState } from 'react';

// True once `value` differs from what it was when `open` became true. Feeds the `dirty` prop of
// Modal / SlideOverDrawer so closing an edited form asks before discarding.
export function useDirty(open: boolean, value: unknown): boolean {
  const json = JSON.stringify(value) ?? '';
  const [base, setBase] = useState<string | null>(null);
  // Snapshot on open and clear on close during render (React's "adjust state on prop change" pattern).
  if (open && base === null) setBase(json);
  if (!open && base !== null) setBase(null);
  return open && base !== null && base !== json;
}
