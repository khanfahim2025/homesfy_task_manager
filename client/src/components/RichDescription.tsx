import type { ReactNode } from 'react';
import { linkify } from './Linkify';
import { IMAGE_TOKEN_RE, OWN_FILE_PREFIX } from '../lib/descriptionImages';

type Segment = { kind: 'text'; text: string } | { kind: 'images'; images: { name: string; url: string }[] };

/** Splits details text into text runs and groups of images that sit next to each other. */
function segments(text: string): Segment[] {
  const out: Segment[] = [];
  let last = 0;
  for (const m of text.matchAll(IMAGE_TOKEN_RE)) {
    const start = m.index ?? 0;
    const between = text.slice(last, start);
    const prev = out[out.length - 1];
    // Only spaces/newlines between two images: same gallery row.
    if (prev?.kind === 'images' && between.trim() === '') {
      prev.images.push({ name: m[1], url: m[2] });
    } else {
      if (between) out.push({ kind: 'text', text: between });
      out.push({ kind: 'images', images: [{ name: m[1], url: m[2] }] });
    }
    last = start + m[0].length;
  }
  if (last < text.length) out.push({ kind: 'text', text: text.slice(last) });

  // Drop the line break right before/after an image row so it doesn't add a blank line.
  return out
    .map((s, i) => {
      if (s.kind !== 'text') return s;
      let t = s.text;
      if (out[i - 1]?.kind === 'images') t = t.replace(/^[ \t]*\r?\n/, '');
      if (out[i + 1]?.kind === 'images') t = t.replace(/\r?\n[ \t]*$/, '');
      return { ...s, text: t };
    })
    .filter((s) => s.kind !== 'text' || s.text.length > 0);
}

interface Props {
  text: string;
  /** Editor preview: maps pending/remote URLs to something the browser can show. */
  previewSrc?: (url: string) => string | null;
}

/**
 * Task details with images shown inline at a medium size. One image on its own
 * shows larger; several in a row show as a gallery. Click opens the full image.
 */
export function RichDescription({ text, previewSrc }: Props) {
  const parts = segments(text);
  return (
    <div className="whitespace-pre-wrap break-words text-slate-700 [overflow-wrap:anywhere]">
      {parts.map((part, i): ReactNode => {
        if (part.kind === 'text') return <span key={i}>{linkify(part.text, `d${i}`)}</span>;
        const single = part.images.length === 1;
        return (
          <div key={i} className="my-2 flex flex-wrap gap-2 whitespace-normal">
            {part.images.map((img, j) => {
              const src = previewSrc ? previewSrc(img.url) : img.url.startsWith(OWN_FILE_PREFIX) ? img.url : null;
              if (!src) {
                return (
                  <span key={j} className="text-xs text-slate-400">
                    [image: {img.name}]
                  </span>
                );
              }
              return (
                <a
                  key={j}
                  href={src}
                  target="_blank"
                  rel="noreferrer"
                  title={img.name}
                  className="block overflow-hidden rounded-lg border border-slate-200 bg-slate-50"
                >
                  <img
                    src={src}
                    alt={img.name}
                    loading="lazy"
                    className={
                      single
                        ? 'block max-h-[360px] w-auto max-w-full object-contain sm:max-w-[520px]'
                        : 'block h-36 w-auto max-w-[260px] object-cover sm:h-44'
                    }
                  />
                </a>
              );
            })}
          </div>
        );
      })}
    </div>
  );
}
