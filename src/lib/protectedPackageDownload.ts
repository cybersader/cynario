import {
  createBoundedBlobByteSink,
  createProtectedPackageZipSink,
  type ProtectedPackageSink,
} from './protectedPackage';
import { createOpfsStagedPackage, opfsAvailable } from './protectedPackageBrowser';
import { PROTECTED_PACKAGE_MEMORY_FALLBACK_BYTES } from './protectedSourceAuthoring';

const DOWNLOAD_RELEASE_DELAY_MS = 60_000;

export interface BrowserProtectedPackageOutput {
  sink: ProtectedPackageSink;
  mode: 'opfs' | 'memory';
  finish(): Promise<void>;
  cleanup(): Promise<void>;
}

export async function createBrowserProtectedPackageOutput(
  filename: string,
  packageId = crypto.randomUUID()
): Promise<BrowserProtectedPackageOutput> {
  if (opfsAvailable()) {
    const staged = await createOpfsStagedPackage(packageId);
    let delivered = false;
    return {
      sink: createProtectedPackageZipSink(staged.sink),
      mode: 'opfs',
      async finish(): Promise<void> {
        triggerDownload(await staged.getFile(), filename);
        delivered = true;
        setTimeout(() => void staged.remove(), DOWNLOAD_RELEASE_DELAY_MS);
      },
      async cleanup(): Promise<void> {
        if (!delivered) await staged.remove();
      },
    };
  }

  const bytes = createBoundedBlobByteSink(PROTECTED_PACKAGE_MEMORY_FALLBACK_BYTES);
  return {
    sink: createProtectedPackageZipSink(bytes),
    mode: 'memory',
    async finish(): Promise<void> {
      triggerDownload(bytes.getBlob(), filename);
    },
    async cleanup(): Promise<void> {
      await bytes.abort(new DOMException('Protected package output cleaned up.', 'AbortError'));
    },
  };
}

function triggerDownload(blob: Blob, filename: string): void {
  if (typeof document === 'undefined')
    throw new Error('Protected package download is unavailable.');
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), DOWNLOAD_RELEASE_DELAY_MS);
}
