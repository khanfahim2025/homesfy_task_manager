import { Hono } from 'hono';
import { AppError } from '../lib/errors';
import { isMainAdmin, isTeamAdmin } from '../lib/taskAccess';
import { deleteObject } from '../lib/s3';
import { verifiedUploads } from './attachments';
import { handleMentions, touchTask } from '../services/taskService';
import { createCommentSchema } from '../validators/comment';
import type { AuthedEnv } from '../types';

/** Mounted at /api/tasks/:id/comments, after the task access check. */
export const commentsRouter = new Hono<AuthedEnv>();

const author = { select: { id: true, name: true, email: true, avatarUrl: true } } as const;
const include = { author, attachments: { orderBy: { createdAt: 'asc' } } } as const;

commentsRouter.get('/', async (c) => {
  const comments = await c.var.db.comment.findMany({
    where: { taskId: c.req.param('id') },
    include,
    orderBy: { createdAt: 'asc' },
  });
  return c.json({ comments });
});

commentsRouter.post('/', async (c) => {
  const taskId = c.req.param('id')!;
  const { body, attachments } = createCommentSchema.parse(await c.req.json());
  const rows = await verifiedUploads(c.var.db, c.env, taskId, c.var.user.id, attachments);
  const notMedia = rows.find((r) => r.type !== 'image' && r.type !== 'video');
  if (notMedia) {
    throw new AppError(400, `"${notMedia.fileName}" is not an image or video`, 'UNSUPPORTED_FILE');
  }
  const comment = await c.var.db.comment.create({
    data: { body, taskId, authorId: c.var.user.id, attachments: { create: rows } },
    include,
  });
  if (body) {
    const mentions = await handleMentions(c.var.db, c.env, taskId, body, c.var.user);
    c.executionCtx.waitUntil(mentions.notify());
  }
  await touchTask(c.var.db, taskId, c.var.user.id);
  return c.json({ comment }, 201);
});

commentsRouter.delete('/:commentId', async (c) => {
  const taskId = c.req.param('id')!;
  const comment = await c.var.db.comment.findFirstOrThrow({
    where: { id: c.req.param('commentId'), taskId },
    include: { attachments: { select: { fileUrl: true } } },
  });
  const task = await c.var.db.task.findUniqueOrThrow({ where: { id: taskId }, select: { team: true } });
  const user = c.var.user;
  const isAdminOfTask = isMainAdmin(user) || (isTeamAdmin(user) && task.team === user.team);
  if (comment.authorId !== user.id && !isAdminOfTask) {
    throw new AppError(403, 'You can only delete your own comments', 'FORBIDDEN');
  }
  // The comment's attachment rows cascade; remove their files from S3 too.
  await c.var.db.comment.delete({ where: { id: comment.id } });
  c.executionCtx.waitUntil(Promise.all(comment.attachments.map((a) => deleteObject(c.env, a.fileUrl))).then(() => undefined));
  await touchTask(c.var.db, taskId, c.var.user.id);
  return c.json({ ok: true });
});
