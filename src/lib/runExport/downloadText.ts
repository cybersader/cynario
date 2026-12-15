import { siteHooks } from '@/lib/telemetry/siteHooks';

/** Save text as a local file through a temporary object URL. Nothing is uploaded. */
export function downloadText(filename: string, body: string, type: string): boolean {
  let url: string | null = null;
  let anchor: HTMLAnchorElement | null = null;
  try {
    const blob = new Blob([body], { type });
    url = URL.createObjectURL(blob);
    anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = filename;
    document.body.appendChild(anchor);
    anchor.click();
    if (type === 'application/json') siteHooks?.exportCompleted('json', blob.size);
    if (type === 'text/csv;charset=utf-8') siteHooks?.exportCompleted('csv', blob.size);
    return true;
  } catch {
    return false;
  } finally {
    anchor?.remove();
    if (url) URL.revokeObjectURL(url);
  }
}
