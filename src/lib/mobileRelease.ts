import { MOBILE_REPO, mobileDownloadUrl } from './downloads';

export interface MobileRelease {
  version: string;
  url: string;
}

/** Phone releases are tagged mobile-v1.2.0; the desktop releases in the same repository are not. */
export function newestMobileVersion(refs: unknown): string[] {
  const list = Array.isArray(refs) ? (refs as Array<{ ref?: unknown }>) : [];
  return list
    .map((r) => /^refs\/tags\/mobile-v(\d+\.\d+\.\d+)$/.exec(String(r?.ref ?? ''))?.[1])
    .filter((v): v is string => !!v)
    .sort((a, b) => {
      const [x, y] = [a, b].map((v) => v.split('.').map(Number));
      return y[0] - x[0] || y[1] - x[1] || y[2] - x[2];
    });
}

/** The newest phone release that really has the app attached, or null when GitHub can't say. */
export async function findMobileRelease(get: typeof fetch = fetch, ms = 4000): Promise<MobileRelease | null> {
  const stop = new AbortController();
  const timer = setTimeout(() => stop.abort(), ms);
  const ask = async (path: string) => {
    const r = await get(`https://api.github.com/repos/${MOBILE_REPO}${path}`, { headers: { Accept: 'application/vnd.github+json' }, signal: stop.signal });
    return r.ok ? r.json() : null;
  };
  try {
    for (const version of newestMobileVersion(await ask('/git/matching-refs/tags/mobile-v')).slice(0, 2)) {
      const url = mobileDownloadUrl(version);
      const release = (await ask(`/releases/tags/mobile-v${version}`)) as { assets?: Array<{ browser_download_url?: string }> } | null;
      if (release?.assets?.some((a) => a.browser_download_url === url)) return { version, url };
    }
    return null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/** Which advice to show. An iPad says it is a Mac, but no Mac has a touch screen. */
export function deviceKind(ua: string, touchPoints = 0): 'android' | 'ios' | 'other' {
  if (/Android/i.test(ua)) return 'android';
  if (/iPhone|iPad|iPod/i.test(ua) || (/Macintosh/i.test(ua) && touchPoints > 1)) return 'ios';
  return 'other';
}
