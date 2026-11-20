import { toast } from 'sonner';

// Awaits the clipboard write and only reports success when it really happened.
export async function copyText(text: string, label = 'Copied'): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    toast.success(label);
    return true;
  } catch {
    toast.error('Could not copy. Select the text and copy it manually.');
    return false;
  }
}
