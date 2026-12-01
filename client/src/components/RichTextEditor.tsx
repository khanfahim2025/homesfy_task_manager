import { useEffect, useRef } from 'react';
import { IMAGE_TOKEN_RE, imageToken, imagesFromClipboard } from '../lib/descriptionImages';

/**
 * Details editor that shows pasted images inline instead of `![name](url)` code.
 * The value is still plain text with image markers, so storage and the task
 * page work the same; only the editing view changes.
 */

const IMG_CLASS =
  'inline-block align-bottom m-1 h-auto max-h-40 w-auto max-w-full rounded-lg border border-slate-200 object-contain sm:max-h-44';

interface Props {
  value: string;
  onChange: (text: string) => void;
  /** Turns a stored/pending/remote image URL into something the browser can show. */
  previewSrc: (url: string) => string | null;
  /** Keeps a pasted file until save; returns its `pending:` key. */
  registerFile: (file: File) => string;
  placeholder?: string;
  className?: string;
}

function makeImg(name: string, url: string, src: string | null): HTMLImageElement {
  const img = document.createElement('img');
  img.dataset.url = url;
  img.dataset.name = name;
  img.alt = name;
  img.title = name;
  img.draggable = false;
  img.className = IMG_CLASS;
  if (src) img.src = src;
  return img;
}

/** DOM → text with image markers. Handles <br>, and the <div>s some browsers add on Enter. */
function serialize(root: HTMLElement): string {
  let out = '';
  const walk = (node: Node) => {
    node.childNodes.forEach((child) => {
      if (child.nodeType === Node.TEXT_NODE) {
        out += (child.nodeValue ?? '').replace(/ /g, ' ');
      } else if (child instanceof HTMLBRElement) {
        if (!child.dataset.end) out += '\n';
      } else if (child instanceof HTMLImageElement) {
        if (child.dataset.url) out += imageToken(child.dataset.name ?? 'image', child.dataset.url);
      } else if (child instanceof HTMLElement) {
        const block = /^(DIV|P|LI|H[1-6])$/.test(child.tagName);
        if (block && out && !out.endsWith('\n')) out += '\n';
        walk(child);
      }
    });
  };
  walk(root);
  return out;
}

/**
 * A trailing line break only shows if something follows it, so the editor
 * always ends with a marker <br> that isn't part of the value.
 */
function ensureEndMarker(root: HTMLElement) {
  root.querySelectorAll('br[data-end]').forEach((br) => {
    if (br !== root.lastChild) br.remove();
  });
  const last = root.lastChild;
  if (!(last instanceof HTMLBRElement && last.dataset.end)) {
    const br = document.createElement('br');
    br.dataset.end = '1';
    root.appendChild(br);
  }
}

/** Text with image markers → DOM. */
function render(root: HTMLElement, text: string, previewSrc: Props['previewSrc']) {
  root.textContent = '';
  let last = 0;
  let prevWasImage = false;
  for (const m of text.matchAll(IMAGE_TOKEN_RE)) {
    const start = m.index ?? 0;
    const between = text.slice(last, start);
    if (between) root.appendChild(document.createTextNode(between));
    // Like the task page: an image row starts on its own line, under "Banner :-" etc.
    const lineSoFar = (prevWasImage && between.trim() === '' ? '' : (text.slice(0, start).split('\n').pop() ?? ''));
    if (lineSoFar.trim() !== '') root.appendChild(document.createTextNode('\n'));
    root.appendChild(makeImg(m[1], m[2], previewSrc(m[2])));
    prevWasImage = true;
    last = start + m[0].length;
  }
  if (last < text.length) root.appendChild(document.createTextNode(text.slice(last)));
  ensureEndMarker(root);
}

/** Current caret range inside the editor, or the end of it. */
function caretRange(root: HTMLElement): Range {
  const sel = window.getSelection();
  if (sel && sel.rangeCount > 0 && root.contains(sel.getRangeAt(0).commonAncestorContainer)) {
    return sel.getRangeAt(0);
  }
  const range = document.createRange();
  range.selectNodeContents(root);
  range.collapse(false);
  return range;
}

/** True when the caret sits right after an image (ignoring spaces), i.e. continuing a gallery. */
function afterImageOrLineStart(root: HTMLElement, range: Range): { afterImage: boolean; lineStart: boolean } {
  const before = document.createRange();
  before.setStart(root, 0);
  before.setEnd(range.startContainer, range.startOffset);
  const frag = before.cloneContents();
  const nodes = Array.from(frag.childNodes);
  // Walk back over whitespace-only text to find what precedes the caret.
  for (let i = nodes.length - 1; i >= 0; i--) {
    const n = nodes[i];
    if (n.nodeType === Node.TEXT_NODE) {
      const t = n.nodeValue ?? '';
      if (t.trim() === '') {
        if (t.includes('\n')) return { afterImage: false, lineStart: true };
        continue;
      }
      return { afterImage: false, lineStart: /\n\s*$/.test(t) };
    }
    if (n instanceof HTMLImageElement) return { afterImage: true, lineStart: false };
    if (n instanceof HTMLBRElement) return { afterImage: false, lineStart: true };
    const last = n.lastChild;
    if (last instanceof HTMLImageElement) return { afterImage: true, lineStart: false };
    return { afterImage: false, lineStart: false };
  }
  return { afterImage: false, lineStart: true };
}

export function RichTextEditor({ value, onChange, previewSrc, registerFile, placeholder, className = '' }: Props) {
  const ref = useRef<HTMLDivElement>(null);
  const lastEmitted = useRef<string | null>(null);

  // Rebuild the DOM only when the value changes from outside (first load, save rewriting URLs).
  useEffect(() => {
    const el = ref.current;
    if (!el || value === lastEmitted.current) return;
    render(el, value, previewSrc);
    lastEmitted.current = value;
  }, [value, previewSrc]);

  const emit = () => {
    const el = ref.current;
    if (!el) return;
    ensureEndMarker(el);
    const text = serialize(el);
    lastEmitted.current = text;
    onChange(text);
  };

  const insertNodes = (nodes: Node[]) => {
    const el = ref.current;
    if (!el) return;
    const range = caretRange(el);
    range.deleteContents();
    const frag = document.createDocumentFragment();
    nodes.forEach((n) => frag.appendChild(n));
    const lastNode = frag.lastChild;
    range.insertNode(frag);
    if (lastNode) {
      const sel = window.getSelection();
      const after = document.createRange();
      after.setStartAfter(lastNode);
      after.collapse(true);
      sel?.removeAllRanges();
      sel?.addRange(after);
    }
    emit();
  };

  const handlePaste = (e: React.ClipboardEvent<HTMLDivElement>) => {
    e.preventDefault();
    const pasted = imagesFromClipboard(e.clipboardData);
    if (!pasted) {
      // Plain text only, so formatting from other sites doesn't come along.
      const text = e.clipboardData.getData('text/plain');
      if (text) insertNodes([document.createTextNode(text)]);
      return;
    }
    const el = ref.current!;
    const { afterImage, lineStart } = afterImageOrLineStart(el, caretRange(el));
    const nodes: Node[] = [];
    // An image after text ("Banner :-") starts on its own line; more images after an image form a gallery row.
    if (!afterImage && !lineStart) nodes.push(document.createTextNode('\n'));
    if (pasted.text) nodes.push(document.createTextNode(`${pasted.text}\n`));
    pasted.files.forEach((file) => {
      const key = registerFile(file);
      nodes.push(makeImg(file.name, key, previewSrc(key)), document.createTextNode(' '));
    });
    pasted.urls.forEach((url) => {
      const name = decodeURIComponent(url.split('/').pop()?.split('?')[0] ?? '') || 'image';
      nodes.push(makeImg(name, url, previewSrc(url)), document.createTextNode(' '));
    });
    insertNodes(nodes);
  };

  return (
    <div className="relative">
      {!value.trim() && placeholder && (
        <div className="pointer-events-none absolute inset-0 overflow-hidden whitespace-pre-wrap px-3.5 py-2.5 text-sm leading-relaxed text-slate-400">
          {placeholder}
        </div>
      )}
    <div
      ref={ref}
      role="textbox"
      aria-multiline="true"
      contentEditable
      suppressContentEditableWarning
      className={`rich-editor ${className}`}
      onInput={emit}
      onPaste={handlePaste}
      onDrop={(e) => {
        const files = Array.from(e.dataTransfer.files ?? []).filter((f) => f.type.startsWith('image/'));
        if (files.length === 0) return;
        e.preventDefault();
        const nodes: Node[] = [];
        files.forEach((file) => {
          const key = registerFile(file);
          nodes.push(makeImg(file.name, key, previewSrc(key)), document.createTextNode(' '));
        });
        insertNodes(nodes);
      }}
      onKeyDown={(e) => {
        // Plain line breaks instead of <div> blocks keep the text simple.
        if (e.key === 'Enter' && !e.shiftKey) {
          e.preventDefault();
          insertNodes([document.createTextNode('\n')]);
        }
      }}
    />
    </div>
  );
}
