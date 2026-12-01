/**
 * Fetches an image from another website so it can be stored in our own S3
 * bucket (hotlinked images break when the source site changes or blocks us).
 */

const TIMEOUT_MS = 15_000;
const EXT_BY_TYPE: Record<string, string> = {
  'image/jpeg': '.jpg',
  'image/png': '.png',
  'image/gif': '.gif',
  'image/webp': '.webp',
  'image/avif': '.avif',
  'image/svg+xml': '.svg',
  'image/bmp': '.bmp',
};

/** Public http(s) hosts only: no localhost, bare IPs in private ranges, or internal names. */
function isPublicHttpUrl(url: URL): boolean {
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return false;
  const host = url.hostname.toLowerCase();
  if (!host.includes('.') || host.endsWith('.local') || host.endsWith('.internal') || host === 'localhost') return false;
  if (host.startsWith('[')) return false; // IPv6 literal
  const ip = host.match(/^(\d+)\.(\d+)\.(\d+)\.(\d+)$/);
  if (ip) {
    const [a, b] = [Number(ip[1]), Number(ip[2])];
    if (a === 10 || a === 127 || a === 0 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || a >= 224) {
      return false;
    }
  }
  return true;
}

export type FetchedImage = { name: string; type: string; body: ArrayBuffer };

export async function fetchRemoteImage(rawUrl: string, maxBytes: number): Promise<FetchedImage> {
  const url = new URL(rawUrl);
  if (!isPublicHttpUrl(url)) throw new Error('Only public http(s) image links can be copied');

  let res: Response;
  try {
    res = await fetch(url.toString(), {
      headers: { accept: 'image/avif,image/webp,image/*;q=0.9', 'user-agent': 'Mozilla/5.0 (compatible; TaskManagerImageFetch/1.0)' },
      redirect: 'follow',
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch {
    throw new Error('Could not reach that website');
  }
  if (!res.ok) {
    await res.body?.cancel();
    throw new Error(`The website answered ${res.status}`);
  }
  const type = (res.headers.get('content-type') ?? '').split(';')[0].trim().toLowerCase();
  if (!type.startsWith('image/')) {
    await res.body?.cancel();
    throw new Error('That link is not an image');
  }
  const declared = Number(res.headers.get('content-length') ?? 0);
  if (declared > maxBytes) {
    await res.body?.cancel();
    throw new Error('Image is too large');
  }
  const body = await res.arrayBuffer();
  if (body.byteLength > maxBytes) throw new Error('Image is too large');
  if (body.byteLength === 0) throw new Error('Image is empty');

  const base = decodeURIComponent(url.pathname.split('/').pop() ?? '').replace(/[^\w.-]+/g, '_').slice(0, 120);
  const ext = EXT_BY_TYPE[type] ?? '';
  const name = base && /\.[a-z0-9]{2,5}$/i.test(base) ? base : `${base || 'image'}${ext}`;
  return { name, type, body };
}
