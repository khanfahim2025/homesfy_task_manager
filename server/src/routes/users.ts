import { Hono, type Context } from 'hono';
import { AppError } from '../lib/errors';
import { createAuthToken } from '../lib/authTokens';
import { inviteEmail, sendEmail } from '../lib/email';
import { forgetCachedUser, requireAdmin } from '../middleware/auth';
import { createUserSchema, updateUserSchema } from '../validators/user';
import { isMainAdmin } from '../lib/taskAccess';
import type { AuthedEnv } from '../types';

export const usersRouter = new Hono<AuthedEnv>();

const select = {
  id: true,
  email: true,
  name: true,
  role: true,
  team: true,
  isActive: true,
  avatarUrl: true,
  createdAt: true,
  defaultObserverIds: true,
} as const;

/** Stored as a JSON string; sent as an array. */
function withObserverList<T extends { defaultObserverIds?: string | null }>(user: T) {
  let ids: string[] = [];
  try {
    const parsed: unknown = JSON.parse(user.defaultObserverIds ?? '[]');
    if (Array.isArray(parsed)) ids = parsed.filter((v): v is string => typeof v === 'string');
  } catch {
    /* treat as none */
  }
  return { ...user, defaultObserverIds: ids };
}

usersRouter.get('/assignable', async (c) => {
  const users = await c.var.db.user.findMany({
    where: { isActive: true },
    select: { id: true, name: true, email: true, role: true, team: true, avatarUrl: true, defaultObserverIds: true },
    orderBy: { name: 'asc' },
  });
  return c.json({ users: users.map(withObserverList) });
});

usersRouter.use('*', requireAdmin);

/**
 * Team admins manage only their own team's people, can't move anyone between
 * teams, and can't touch main admins. Main admins manage everyone.
 */
async function assertCanManage(c: Context<AuthedEnv>, targetId: string) {
  const me = c.var.user;
  if (isMainAdmin(me)) return;
  const target = await c.var.db.user.findUniqueOrThrow({ where: { id: targetId }, select: { team: true, role: true } });
  if (target.team !== me.team || target.role === 'super_admin') {
    throw new AppError(403, 'You can only manage people in your own team', 'FORBIDDEN');
  }
}

usersRouter.get('/', async (c) => {
  const me = c.var.user;
  const users = await c.var.db.user.findMany({
    where: isMainAdmin(me) ? {} : { team: me.team },
    select,
    orderBy: { name: 'asc' },
  });
  return c.json({ users: users.map(withObserverList) });
});

async function inviteUser(c: Context<AuthedEnv>, user: { id: string; email: string; name: string }) {
  const url = await createAuthToken(c.var.db, c.env.APP_URL, {
    userId: user.id,
    email: user.email,
    purpose: 'set_password',
    createdById: c.var.user.id,
  });
  c.executionCtx.waitUntil(
    sendEmail(c.env, { to: user.email, subject: 'Your Task Manager invite', html: inviteEmail(user.name, url) })
  );
  return url;
}

usersRouter.post('/', async (c) => {
  const input = createUserSchema.parse(await c.req.json());
  const me = c.var.user;
  const { email, name } = input;
  // Team admins add people to their own team only, and can't create main admins.
  const team = isMainAdmin(me) ? input.team : me.team;
  if (!isMainAdmin(me) && input.role === 'super_admin') {
    throw new AppError(403, 'Only a main admin can create main admins', 'FORBIDDEN');
  }
  const role = input.role;
  const domain = c.env.ALLOWED_EMAIL_DOMAIN;
  if (domain && email.split('@')[1] !== domain.toLowerCase()) {
    throw new AppError(403, `Only @${domain} accounts are allowed`, 'BAD_DOMAIN');
  }
  if (await c.var.db.user.findUnique({ where: { email }, select: { id: true } })) {
    throw new AppError(409, 'An account with that email already exists', 'EMAIL_TAKEN');
  }

  const user = await c.var.db.user.create({
    data: { email, name, role: role ?? 'member', team: team ?? 'tech' },
    select,
  });
  const inviteUrl = await inviteUser(c, user);
  return c.json({ user: withObserverList(user), inviteUrl }, 201);
});

usersRouter.post('/:id/invite-link', async (c) => {
  await assertCanManage(c, c.req.param('id'));
  const user = await c.var.db.user.findUniqueOrThrow({
    where: { id: c.req.param('id') },
    select: { id: true, email: true, name: true, isActive: true },
  });
  if (!user.isActive) throw new AppError(403, 'Cannot invite deactivated user', 'INACTIVE');
  return c.json({ url: await inviteUser(c, user) });
});

usersRouter.post('/:id/login-link', async (c) => {
  await assertCanManage(c, c.req.param('id'));
  const user = await c.var.db.user.findUniqueOrThrow({
    where: { id: c.req.param('id') },
    select: { id: true, email: true, isActive: true },
  });
  if (!user.isActive) throw new AppError(403, 'Cannot create login link for deactivated user', 'INACTIVE');
  const url = await createAuthToken(c.var.db, c.env.APP_URL, {
    userId: user.id,
    email: user.email,
    purpose: 'login',
    createdById: c.var.user.id,
  });
  return c.json({ url });
});

usersRouter.patch('/:id', async (c) => {
  const { defaultObserverIds, ...input } = updateUserSchema.parse(await c.req.json());
  await assertCanManage(c, c.req.param('id'));
  if (!isMainAdmin(c.var.user)) {
    if (input.team !== undefined && input.team !== c.var.user.team) {
      throw new AppError(403, 'Only a main admin can move people between teams', 'FORBIDDEN');
    }
    if (input.role === 'super_admin') throw new AppError(403, 'Only a main admin can make main admins', 'FORBIDDEN');
  }
  const data = {
    ...input,
    ...(defaultObserverIds !== undefined ? { defaultObserverIds: JSON.stringify([...new Set(defaultObserverIds)]) } : {}),
    // Deactivating also ends every session the user has open.
    ...(input.isActive === false ? { sessionVersion: { increment: 1 } } : {}),
  };
  const user = await c.var.db.user.update({ where: { id: c.req.param('id') }, data, select });
  forgetCachedUser(user.id);
  return c.json({ user: withObserverList(user) });
});

/** Signs the user out on every device (their existing cookies stop working). */
usersRouter.post('/:id/sign-out', async (c) => {
  await assertCanManage(c, c.req.param('id'));
  const user = await c.var.db.user.update({
    where: { id: c.req.param('id') },
    data: { sessionVersion: { increment: 1 } },
    select: { id: true },
  });
  forgetCachedUser(user.id);
  return c.json({ ok: true });
});
