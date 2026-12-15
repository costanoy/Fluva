import { IN_ANDROID_APP } from './saveFile';
import { getLang, t } from '../i18n/translations';

/** The document scanner is Google's ML Kit one, so only the Android app has
 * it. iOS would need Apple's VisionKit, which isn't wired up yet, so the
 * button stays hidden there too (and on the website and the desktop app).
 * In the Vite dev server, `?scanner=preview` shows it in a desktop browser so
 * the design can be reviewed; `import.meta.env.DEV` is a literal `false` in a
 * production build, so Vite drops that whole branch from the bundle. */
export const CAN_SCAN =
  IN_ANDROID_APP ||
  (import.meta.env.DEV && typeof window !== 'undefined' && new URLSearchParams(window.location.search).get('scanner') === 'preview');

const pad = (n: number) => String(n).padStart(2, '0');

/** "Documento escaneado 14-12-2026 20h51" / "Scanned document 2026-12-14 20.51"
 * (+ ".pdf"). No ":" or "/", which file systems refuse. */
export function scannedFileName(date: Date): string {
  const d = pad(date.getDate());
  const mo = pad(date.getMonth() + 1);
  const h = pad(date.getHours());
  const mi = pad(date.getMinutes());
  const stamp =
    getLang() === 'pt'
      ? `${d}-${mo}-${date.getFullYear()} ${h}h${mi}`
      : `${date.getFullYear()}-${mo}-${d} ${h}.${mi}`;
  return `${t('scan.fileName', { date: stamp })}.pdf`;
}

/** Opens the native scanner. Resolves with the scanned PDF, or null when the
 * person closed the scanner without scanning anything. Rejects with the
 * native error string (see `scanError`). */
export async function scanDocument(): Promise<File | null> {
  const { invoke } = await import('@tauri-apps/api/core');
  const bytes = await invoke<ArrayBuffer>('scan_document');
  if (!bytes || bytes.byteLength === 0) return null;
  return new File([bytes], scannedFileName(new Date()), { type: 'application/pdf' });
}

export type ScanErrorKind = 'unavailable' | 'download' | 'tooLarge' | 'failed';

/** The native side rejects with "CODE: detail". Anything unknown (including
 * UNSUPPORTED, i.e. not Android) counts as a generic failure. */
export function scanError(err: unknown): { kind: ScanErrorKind; detail: string } {
  const raw = typeof err === 'string' ? err : err instanceof Error ? err.message : String(err ?? '');
  const m = /^([A-Z_]+):\s*([\s\S]*)$/.exec(raw);
  const code = m?.[1] ?? '';
  const detail = (m ? m[2] : raw).trim();
  if (code === 'UNAVAILABLE') return { kind: 'unavailable', detail };
  if (code === 'DOWNLOAD_FAILED') return { kind: 'download', detail };
  if (code === 'TOO_LARGE') return { kind: 'tooLarge', detail };
  return { kind: 'failed', detail };
}

/** The website opened in a browser on an Android phone (not the Tauri app, not
 * desktop, not iOS) offers the APK. `?app-download=preview` shows it in the
 * dev server only; Vite drops that branch from production builds. */
export const CAN_DOWNLOAD_APP =
  typeof window !== 'undefined' &&
  ((!('__TAURI_INTERNALS__' in window) && /Android/i.test(navigator.userAgent)) ||
    (import.meta.env.DEV && new URLSearchParams(window.location.search).get('app-download') === 'preview'));

/** The signed APK, served from the site root (see public/.htaccess). */
export const APP_DOWNLOAD_URL = '/fluva.apk';
