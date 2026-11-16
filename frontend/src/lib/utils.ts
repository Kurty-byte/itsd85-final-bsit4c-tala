export { cn } from "cn"

// ?demo=1 turns demo tools on for this tab; ?demo=0 turns them off.
export const isDemo = (): boolean => {
  try {
    const q = new URLSearchParams(location.search).get('demo');
    if (q !== null) sessionStorage.setItem('smartlab_demo', q === '1' ? '1' : '0');
    return sessionStorage.getItem('smartlab_demo') === '1';
  } catch { return new URLSearchParams(location.search).get('demo') === '1'; }
};
