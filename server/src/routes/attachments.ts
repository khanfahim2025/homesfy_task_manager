import { Hono } from 'hono';
import { AppError } from '../lib/errors';
import { classifyAttachment } from '../lib/attachmentType';
import {
  DOWNLOAD_TTL_S,
  FILE_URL_PREFIX,
  deleteObject,
  isStoredName,
  newStoredName,
  objectExists,
  presignDownload,
  presignUpload,
  putObject,
} from '../lib/s3';
import { fetchRemoteImage } from '../lib/remoteImage';
import { assertTaskAccess } from '../lib/taskAccess';
import { attachmentFolder, touchTask } from '../services/taskService';
import { completeUploadsSchema, importImagesSchema, requestUploadsSchema } from '../validators/attachment';
import type { AuthedEnv } from '../types';

const uploadedBy = { select: { id: true, name: true } } as const;

/**
 * Mounted at /api/tasks/:id/attachments, after the task access check.
 * Upload flow: POST /uploads → browser PUTs each file to S3 → POST / to record them.
 */
export const taskAttachmentsRouter = new Hono<AuthedEnv>();

taskAttachmentsRouter.get('/', async (c) => {
  const attachments = await c.var.db.attachment.findMany({
    where: { taskId: c.req.param('id'), commentId: null },
    include: { uploadedBy },
    orderBy: { createdAt: 'desc' },
  });
  return c.json({ attachments });
});

taskAttachmentsRouter.post('/uploads', async (c) => {
  const { files } = requestUploadsSchema.parse(await c.req.json());
  const maxMb = Number(c.env.MAX_UPLOAD_MB ?? 100);
  const maxVideoMb = Number(c.env.MAX_VIDEO_UPLOAD_MB ?? 500);
  for (const f of files) {
    const isVideo = classifyAttachment(f.name, f.type) === 'video';
    const limitMb = isVideo ? maxVideoMb : maxMb;
    if (f.size > limitMb * 1024 * 1024) {
      throw new AppError(
        413,
        `"${f.name}" is too large — maximum size is ${limitMb} MB per ${isVideo ? 'video' : 'file'}`,
        'FILE_TOO_LARGE'
      );
    }
  }

  const folder = await attachmentFolder(c.var.db, c.req.param('id')!);
  const uploads = await Promise.all(
    files.map(async (file) => {
      const storedName = newStoredName(folder, file.name);
      return { storedName, uploadUrl: await presignUpload(c.env, storedName, file.type, file.size) };
    })
  );
  return c.json({ uploads });
});

type UploadedFile = { storedName: string; name: string; type: string };

/**
 * Checks that each file was uploaded into this task's S3 folder and returns the
 * rows to store. Throws if any upload is missing. Shared with comment uploads.
 */
export async function verifiedUploads(
  db: AuthedEnv['Variables']['db'],
  env: AuthedEnv['Bindings'],
  taskId: string,
  userId: string,
  files: UploadedFile[]
) {
  const folder = await attachmentFolder(db, taskId);
  const present = await Promise.all(
    files.map(
      (f) =>
        isStoredName(f.storedName) &&
        f.storedName.startsWith(`${folder}/`) &&
        objectExists(env, f.storedName)
    )
  );
  const missing = files.find((_, i) => !present[i]);
  if (missing) throw new AppError(400, `Upload of "${missing.name}" did not complete`, 'UPLOAD_MISSING');

  return files.map((file) => ({
    taskId,
    uploadedById: userId,
    fileName: file.name,
    fileUrl: `${FILE_URL_PREFIX}${file.storedName}`,
    mimeType: file.type,
    type: classifyAttachment(file.name, file.type),
  }));
}

taskAttachmentsRouter.post('/', async (c) => {
  const taskId = c.req.param('id')!;
  const { files } = completeUploadsSchema.parse(await c.req.json());
  const rows = await verifiedUploads(c.var.db, c.env, taskId, c.var.user.id, files);
  const attachments = await Promise.all(
    rows.map((data) => c.var.db.attachment.create({ data, include: { uploadedBy } }))
  );
  await touchTask(c.var.db, taskId, c.var.user.id);
  return c.json({ attachments }, 201);
});

/**
 * Images copied from other websites (pasted into the task details): the Worker
 * downloads each one and stores it like an uploaded file. Each URL succeeds or
 * fails on its own, so one blocked image doesn't lose the rest.
 */
taskAttachmentsRouter.post('/import', async (c) => {
  const taskId = c.req.param('id')!;
  const { urls } = importImagesSchema.parse(await c.req.json());
  const maxBytes = Number(c.env.MAX_UPLOAD_MB ?? 100) * 1024 * 1024;
  const folder = await attachmentFolder(c.var.db, taskId);

  const results = await Promise.all(
    urls.map(async (url) => {
      try {
        const image = await fetchRemoteImage(url, maxBytes);
        const storedName = newStoredName(folder, image.name);
        await putObject(c.env, storedName, image.body, image.type);
        const attachment = await c.var.db.attachment.create({
          data: {
            taskId,
            uploadedById: c.var.user.id,
            fileName: image.name,
            fileUrl: `${FILE_URL_PREFIX}${storedName}`,
            mimeType: image.type,
            type: 'image',
          },
          include: { uploadedBy },
        });
        return { url, attachment };
      } catch (err) {
        return { url, error: err instanceof Error ? err.message : 'Could not copy this image' };
      }
    })
  );
  if (results.some((r) => 'attachment' in r)) await touchTask(c.var.db, taskId, c.var.user.id);
  return c.json({ results });
});

taskAttachmentsRouter.delete('/:attachmentId', async (c) => {
  const taskId = c.req.param('id')!;
  const attachment = await c.var.db.attachment.findFirstOrThrow({
    where: { id: c.req.param('attachmentId'), taskId },
  });
  await c.var.db.attachment.delete({ where: { id: attachment.id } });
  c.executionCtx.waitUntil(deleteObject(c.env, attachment.fileUrl));
  await touchTask(c.var.db, taskId, c.var.user.id);
  return c.json({ ok: true });
});

/** Mounted at /api/attachments: redirects a stored file to a presigned S3 URL. */
export const attachmentFilesRouter = new Hono<AuthedEnv>();

attachmentFilesRouter.get('/files/:name{.+}', async (c) => {
  const name = c.req.param('name');
  const attachment = isStoredName(name)
    ? await c.var.db.attachment.findFirst({
        where: { fileUrl: `${FILE_URL_PREFIX}${name}` },
        select: { taskId: true, fileName: true },
      })
    : null;
  if (!attachment) throw new AppError(404, 'File not found', 'NOT_FOUND');
  await assertTaskAccess(c.var.db, c.var.user, attachment.taskId);

  // ?download=1 saves the file instead of showing it. That redirect is never
  // cached: S3 answers <img> loads without CORS headers, and a download that
  // reused the same cached URL would get that copy and be blocked.
  const download = c.req.query('download') !== undefined;
  c.header('Cache-Control', download ? 'no-store' : `private, max-age=${DOWNLOAD_TTL_S - 300}`);
  const disposition = download ? 'attachment' : 'inline';
  return c.redirect(await presignDownload(c.env, name, attachment.fileName, disposition), 302);
});
