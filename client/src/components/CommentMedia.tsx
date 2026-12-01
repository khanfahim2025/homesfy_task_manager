import { useEffect, useMemo, useRef } from 'react';
import { FilmIcon, PhotoIcon, XMarkIcon } from '@heroicons/react/24/outline';
import type { Attachment } from '../types';

export const COMMENT_MEDIA_ACCEPT = 'image/*,video/*';
export const MAX_COMMENT_FILES = 10;

export function isMediaFile(file: File): boolean {
  return file.type.startsWith('image/') || file.type.startsWith('video/');
}

/** Images and videos posted with a comment. */
export function CommentAttachments({ attachments }: { attachments: Attachment[] }) {
  if (attachments.length === 0) return null;
  return (
    <div className="mt-2 flex flex-wrap gap-2">
      {attachments.map((a) =>
        a.type === 'video' ? (
          <video
            key={a.id}
            src={a.fileUrl}
            controls
            preload="metadata"
            className="max-h-64 w-full max-w-sm rounded-lg border border-slate-200 bg-black"
          />
        ) : (
          <a
            key={a.id}
            href={a.fileUrl}
            target="_blank"
            rel="noreferrer"
            title={a.fileName ?? 'Image'}
            className="block overflow-hidden rounded-lg border border-slate-200 bg-white"
          >
            <img
              src={a.fileUrl}
              alt={a.fileName ?? 'Image'}
              loading="lazy"
              className="h-32 w-32 object-cover transition hover:scale-105 sm:h-40 sm:w-40"
            />
          </a>
        )
      )}
    </div>
  );
}

/** Previews of images/videos chosen for a comment that hasn't been posted yet. */
export function PendingCommentFiles({
  files,
  onRemove,
  disabled,
}: {
  files: File[];
  onRemove: (index: number) => void;
  disabled?: boolean;
}) {
  const urls = useMemo(() => files.map((f) => URL.createObjectURL(f)), [files]);
  useEffect(() => () => urls.forEach((u) => URL.revokeObjectURL(u)), [urls]);

  if (files.length === 0) return null;
  return (
    <div className="flex flex-wrap gap-2">
      {files.map((file, i) => (
        <div
          key={`${file.name}-${file.lastModified}-${i}`}
          className="group relative h-20 w-20 overflow-hidden rounded-lg border border-slate-200 bg-slate-100"
          title={file.name}
        >
          {file.type.startsWith('video/') ? (
            <>
              <video src={urls[i]} muted preload="metadata" className="h-full w-full object-cover" />
              <FilmIcon className="pointer-events-none absolute inset-0 m-auto h-7 w-7 text-white drop-shadow" />
            </>
          ) : (
            <img src={urls[i]} alt={file.name} className="h-full w-full object-cover" />
          )}
          {!disabled && (
            <button
              type="button"
              onClick={() => onRemove(i)}
              className="absolute right-1 top-1 rounded-full bg-black/60 p-0.5 text-white hover:bg-red-500"
              aria-label={`Remove ${file.name}`}
            >
              <XMarkIcon className="h-3.5 w-3.5" />
            </button>
          )}
        </div>
      ))}
    </div>
  );
}

/** Paperclip-style button that opens the file chooser for images and videos. */
export function CommentMediaButton({
  onPick,
  disabled,
}: {
  onPick: (files: File[]) => void;
  disabled?: boolean;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  return (
    <>
      <button
        type="button"
        className="btn-secondary inline-flex items-center gap-1.5"
        onClick={() => inputRef.current?.click()}
        disabled={disabled}
        title="Add images or videos"
      >
        <PhotoIcon className="h-4 w-4" />
        <span className="sm:hidden lg:inline">Media</span>
      </button>
      <input
        ref={inputRef}
        type="file"
        multiple
        accept={COMMENT_MEDIA_ACCEPT}
        className="hidden"
        onChange={(e) => {
          onPick(Array.from(e.target.files ?? []));
          e.target.value = '';
        }}
      />
    </>
  );
}
