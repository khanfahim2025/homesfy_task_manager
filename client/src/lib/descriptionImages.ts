import { api } from '../api/client';

/**
 * Images inside a task's details are stored in the text as `![name](url)`.
 * While editing, the url can be `pending:<key>` (a pasted file not uploaded yet)
 * or an image link copied from another website. On save, both are turned into
 * our own `/api/attachments/files/...` URLs.
 */
export const IMAGE_TOKEN_RE = /!\[([^\]\n]*)\]\(([^)\s]+)\)/g;
export const OWN_FILE_PREFIX = '/api/attachments/files/';
const PENDING = 'pending:';

export function imageToken(name: string, url: string): string {
  return `![${name.replace(/[\]\n]/g, ' ').trim() || 'image'}](${url})`;
}

export function isPendingUrl(url: string): boolean {
  return url.startsWith(PENDING);
}

/** Text with image markers removed, for short previews like task cards. */
export function stripImageTokens(text: string): string {
  return text.replace(IMAGE_TOKEN_RE, ' ').replace(/[ \t]{2,}/g, ' ').trim();
}

/** Our own file URLs used as images in the text, so the attachment list can skip them. */
export function ownImageUrls(text: string | null | undefined): Set<string> {
  const urls = new Set<string>();
  for (const m of (text ?? '').matchAll(IMAGE_TOKEN_RE)) {
    if (m[2].startsWith(OWN_FILE_PREFIX)) urls.add(m[2]);
  }
  return urls;
}

function dataUrlToFile(dataUrl: string, index: number): File | null {
  const m = dataUrl.match(/^data:(image\/[\w.+-]+);base64,(.+)$/);
  if (!m) return null;
  try {
    const bytes = Uint8Array.from(atob(m[2]), (ch) => ch.charCodeAt(0));
    const ext = m[1].split('/')[1].replace('jpeg', 'jpg').replace('svg+xml', 'svg');
    return new File([bytes], `pasted-${index + 1}.${ext}`, { type: m[1] });
  } catch {
    return null;
  }
}

/** The real image address of an <img>, skipping lazy-load placeholders. */
function imgSource(img: HTMLImageElement): string | null {
  const candidates = [
    img.getAttribute('src'),
    img.getAttribute('data-src'),
    img.getAttribute('data-lazy-src'),
    img.getAttribute('data-original'),
    img.getAttribute('srcset')?.split(',').pop()?.trim().split(/\s+/)[0] ?? null,
  ];
  for (const c of candidates) {
    if (!c) continue;
    if (/^https?:\/\//i.test(c)) return c;
    if (c.startsWith('//')) return `https:${c}`;
    if (c.startsWith('data:image/') && c.length > 200) return c; // tiny data: URIs are placeholders
  }
  return null;
}

export type PastedImages = { files: File[]; urls: string[]; text: string };

/**
 * Images on the clipboard. "Copy image" gives a file; copying part of a web
 * page gives HTML whose <img> tags point at that site.
 */
export function imagesFromClipboard(data: DataTransfer): PastedImages | null {
  const files = Array.from(data.files ?? []).filter((f) => f.type.startsWith('image/'));
  if (files.length > 0) return { files, urls: [], text: '' };

  const html = data.getData('text/html');
  if (!html || !/<img/i.test(html)) return null;
  const doc = new DOMParser().parseFromString(html, 'text/html');
  const urls: string[] = [];
  const dataFiles: File[] = [];
  doc.querySelectorAll('img').forEach((img) => {
    const src = imgSource(img);
    if (!src) return;
    if (src.startsWith('data:')) {
      const f = dataUrlToFile(src, dataFiles.length);
      if (f) dataFiles.push(f);
    } else if (!urls.includes(src)) {
      urls.push(src);
    }
  });
  if (urls.length === 0 && dataFiles.length === 0) return null;
  return { files: dataFiles, urls, text: data.getData('text/plain').trim() };
}

export type ResolveResult = { text: string; failed: string[] };

/**
 * Uploads pasted files and copies remote images into this task's storage,
 * then rewrites the markers to point at our own files. Images that can't be
 * copied are left as a plain link so nothing the user pasted is lost.
 */
export async function resolveDescriptionImages(
  taskId: string,
  text: string,
  pending: Map<string, File>
): Promise<ResolveResult> {
  const tokens = [...text.matchAll(IMAGE_TOKEN_RE)];
  const pendingKeys = [...new Set(tokens.map((m) => m[2]).filter((u) => isPendingUrl(u) && pending.has(u)))];
  const remote = [...new Set(tokens.map((m) => m[2]).filter((u) => /^https?:\/\//i.test(u)))];
  if (pendingKeys.length === 0 && remote.length === 0) return { text, failed: [] };

  const replaced = new Map<string, string | null>();
  if (pendingKeys.length > 0) {
    const uploaded = await api.uploadAttachments(taskId, pendingKeys.map((k) => pending.get(k)!));
    pendingKeys.forEach((k, i) => replaced.set(k, uploaded[i]?.fileUrl ?? null));
  }
  const failed: string[] = [];
  if (remote.length > 0) {
    const results = await api.importImages(taskId, remote);
    for (const r of results) {
      replaced.set(r.url, r.attachment?.fileUrl ?? null);
      if (!r.attachment) failed.push(`${r.url} (${r.error ?? 'failed'})`);
    }
  }

  const next = text.replace(IMAGE_TOKEN_RE, (whole, name: string, url: string) => {
    if (!replaced.has(url)) return isPendingUrl(url) ? '' : whole;
    const own = replaced.get(url);
    if (own) return imageToken(name, own);
    return isPendingUrl(url) ? '' : url;
  });
  return { text: next, failed };
}
