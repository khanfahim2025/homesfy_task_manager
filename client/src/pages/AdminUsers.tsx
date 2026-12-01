import { useEffect, useMemo, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  CheckCircleIcon,
  EllipsisHorizontalIcon,
  KeyIcon,
  LinkIcon,
  MagnifyingGlassIcon,
  PencilSquareIcon,
  PlusIcon,
  UserGroupIcon,
  XMarkIcon,
} from '@heroicons/react/24/outline';
import { api, ApiError } from '../api/client';
import type { Role, Team, User } from '../types';
import { CopyButton } from '../components/CopyButton';
import { UserMultiSelect } from '../components/UserMultiSelect';
import { getAvatarColor, getInitials, TEAM_DESCRIPTIONS, TEAM_LABELS, TEAM_ORDER } from '../lib/format';
import { isMainAdmin, ROLE_LABELS } from '../lib/roles';
import { useAuth } from '../context/AuthContext';

type StatusFilter = 'active' | 'inactive' | 'all';

const TEAM_DOT: Record<Team, string> = {
  tech: 'bg-[#2fc6f6]',
  digital: 'bg-violet-500',
  creative: 'bg-pink-500',
  finance: 'bg-amber-500',
};

const ROLE_ORDER: Record<Role, number> = { super_admin: 0, admin: 1, manager: 2, member: 3 };

/** Small dropdown for the less common actions, closed by clicking elsewhere or Escape. */
function RowMenu({ children }: { children: (close: () => void) => React.ReactNode }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (!ref.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);
  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        className="rounded-lg p-1.5 text-slate-400 transition hover:bg-slate-100 hover:text-slate-700"
        onClick={() => setOpen((o) => !o)}
        aria-label="More actions"
        aria-expanded={open}
      >
        <EllipsisHorizontalIcon className="h-5 w-5" />
      </button>
      {open && (
        <div className="card absolute right-0 top-full z-30 mt-1 w-56 p-1.5 text-sm shadow-xl">
          {children(() => setOpen(false))}
        </div>
      )}
    </div>
  );
}

function MenuItem({
  onClick,
  disabled,
  danger,
  children,
}: {
  onClick: () => void;
  disabled?: boolean;
  danger?: boolean;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={onClick}
      className={`flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-left transition disabled:cursor-not-allowed disabled:opacity-50 ${
        danger ? 'text-red-600 hover:bg-red-50' : 'text-slate-700 hover:bg-slate-100'
      }`}
    >
      {children}
    </button>
  );
}

function LinkBanner({
  title,
  url,
  onDismiss,
}: {
  title: string;
  url: string;
  onDismiss: () => void;
}) {
  return (
    <div className="mb-5 overflow-hidden rounded-2xl border border-[#2fc6f6]/25 bg-gradient-to-r from-[#2fc6f6]/8 to-white p-4 shadow-sm">
      <div className="flex items-start justify-between gap-3">
        <div className="flex min-w-0 items-start gap-3">
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[#2fc6f6]/15">
            <CheckCircleIcon className="h-5 w-5 text-[#1a8fb8]" />
          </div>
          <div className="min-w-0">
            <p className="text-sm font-semibold text-slate-900">{title}</p>
            <p className="mt-0.5 text-xs text-slate-500">Copy and send this link to the team member.</p>
            <div className="mt-3 flex flex-wrap items-center gap-2">
              <code className="max-w-full truncate rounded-lg border border-slate-200/80 bg-white px-3 py-2 text-xs text-slate-700">
                {url}
              </code>
              <CopyButton text={url} label="Copy link" />
            </div>
          </div>
        </div>
        <button
          type="button"
          onClick={onDismiss}
          className="rounded-lg p-1.5 text-slate-400 transition hover:bg-white hover:text-slate-600"
          aria-label="Dismiss"
        >
          <XMarkIcon className="h-4 w-4" />
        </button>
      </div>
    </div>
  );
}

function AddUserModal({
  open,
  onClose,
  onCreated,
}: {
  open: boolean;
  onClose: () => void;
  onCreated: (inviteUrl: string) => void;
}) {
  const qc = useQueryClient();
  const { user: me } = useAuth();
  const main = isMainAdmin(me);
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [role, setRole] = useState<Role>('member');
  const [team, setTeam] = useState<Team>(me?.team ?? 'tech');
  const [formError, setFormError] = useState<string | null>(null);

  const createMutation = useMutation({
    mutationFn: () => api.createUser({ name, email, role, team: main ? team : (me?.team ?? team) }),
    onSuccess: (data) => {
      setName('');
      setEmail('');
      setRole('member');
      setTeam('tech');
      setFormError(null);
      qc.invalidateQueries({ queryKey: ['admin-users'] });
      qc.invalidateQueries({ queryKey: ['users'] });
      onCreated(data.inviteUrl);
      onClose();
    },
    onError: (err) =>
      setFormError(err instanceof ApiError ? err.message : 'Could not create user'),
  });

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center p-4 sm:items-center">
      <button
        type="button"
        className="absolute inset-0 bg-slate-900/40 backdrop-blur-[2px]"
        aria-label="Close dialog"
        onClick={onClose}
      />
      <div className="relative w-full max-w-lg overflow-hidden rounded-2xl border border-slate-200/80 bg-white shadow-2xl">
        <div className="flex items-center justify-between border-b border-slate-100 px-5 py-4">
          <div>
            <h2 className="text-lg font-bold text-slate-900">Add team member</h2>
            <p className="mt-0.5 text-sm text-slate-500">Create an account and get a set-password link.</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-xl p-2 text-slate-400 transition hover:bg-slate-100 hover:text-slate-600"
          >
            <XMarkIcon className="h-5 w-5" />
          </button>
        </div>

        <form
          className="space-y-4 p-5"
          onSubmit={(e) => {
            e.preventDefault();
            createMutation.mutate();
          }}
        >
          {formError && (
            <div className="rounded-xl bg-red-50 px-4 py-3 text-sm text-red-600 ring-1 ring-red-100">
              {formError}
            </div>
          )}

          <div>
            <label className="label">Full name</label>
            <input
              className="input"
              required
              autoFocus
              placeholder="Ashwini Poojary"
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
          </div>

          <div>
            <label className="label">Work email</label>
            <input
              type="email"
              className="input"
              required
              placeholder="name@homesfy.in"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
            />
          </div>

          <div>
            <label className="label">Role</label>
            <div className={`grid gap-2 ${main ? 'grid-cols-2' : 'grid-cols-3'}`}>
              {(main ? (['member', 'manager', 'admin', 'super_admin'] as const) : (['member', 'manager', 'admin'] as const)).map((option) => (
                <button
                  key={option}
                  type="button"
                  onClick={() => setRole(option)}
                  className={`rounded-xl border px-3 py-3 text-left transition ${
                    role === option
                      ? 'border-[#2fc6f6] bg-[#2fc6f6]/5 ring-2 ring-[#2fc6f6]/20'
                      : 'border-slate-200 hover:border-slate-300 hover:bg-slate-50'
                  }`}
                >
                  <p className="text-sm font-semibold text-slate-800">{ROLE_LABELS[option]}</p>
                  <p className="mt-0.5 text-xs text-slate-500">
                    {option === 'super_admin'
                      ? 'All teams and people'
                      : option === 'admin'
                        ? 'Runs their team'
                        : option === 'manager'
                          ? 'Points & team tasks'
                          : 'Work on tasks'}
                  </p>
                </button>
              ))}
            </div>
          </div>

          {main ? (
          <div>
            <label className="label">Team</label>
            <div className="grid grid-cols-2 gap-2">
              {TEAM_ORDER.map((option) => (
                <button
                  key={option}
                  type="button"
                  onClick={() => setTeam(option)}
                  className={`rounded-xl border px-3 py-3 text-left transition ${
                    team === option
                      ? 'border-[#2fc6f6] bg-[#2fc6f6]/5 ring-2 ring-[#2fc6f6]/20'
                      : 'border-slate-200 hover:border-slate-300 hover:bg-slate-50'
                  }`}
                >
                  <p className="text-sm font-semibold text-slate-800">{TEAM_LABELS[option]}</p>
                  <p className="mt-0.5 text-xs text-slate-500">
                    {TEAM_DESCRIPTIONS[option]}
                  </p>
                </button>
              ))}
            </div>
          </div>
          ) : (
            <p className="text-xs text-slate-500">
              They'll join <span className="font-semibold">{me?.team ? TEAM_LABELS[me.team] : 'your team'}</span>.
            </p>
          )}

          <div className="flex gap-2 pt-1">
            <button type="button" className="btn-secondary flex-1" onClick={onClose}>
              Cancel
            </button>
            <button type="submit" className="btn-primary flex-1" disabled={createMutation.isPending}>
              {createMutation.isPending ? 'Creating…' : 'Create & get link'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

function UserRow({
  user,
  allUsers,
  onUpdated,
}: {
  user: User;
  allUsers: User[];
  onUpdated: () => void;
}) {
  const qc = useQueryClient();
  const { user: me } = useAuth();
  const main = isMainAdmin(me);
  // Team admins can't change main admins.
  const locked = !main && user.role === 'super_admin';
  const [link, setLink] = useState<{ url: string; type: 'invite' | 'login' } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [editingObservers, setEditingObservers] = useState(false);
  const [signedOut, setSignedOut] = useState(false);
  const active = user.isActive !== false;
  const fail = (err: unknown) => setError(err instanceof ApiError ? err.message : 'Something went wrong');

  const updateMutation = useMutation({
    mutationFn: (input: { role?: Role; team?: Team; isActive?: boolean }) => api.updateUser(user.id, input),
    onSuccess: () => {
      setError(null);
      onUpdated();
    },
    onError: fail,
  });
  const observersMutation = useMutation({
    mutationFn: (ids: string[]) => api.updateUser(user.id, { defaultObserverIds: ids }),
    onSuccess: () => {
      onUpdated();
      void qc.invalidateQueries({ queryKey: ['users'] });
    },
    onError: fail,
  });
  const inviteMutation = useMutation({
    mutationFn: () => api.createInviteLink(user.id),
    onSuccess: (data) => setLink({ url: data.url, type: 'invite' }),
    onError: fail,
  });
  const loginMutation = useMutation({
    mutationFn: () => api.createLoginLink(user.id),
    onSuccess: (data) => setLink({ url: data.url, type: 'login' }),
    onError: fail,
  });
  const signOutMutation = useMutation({
    mutationFn: () => api.signOutUser(user.id),
    onSuccess: () => setSignedOut(true),
    onError: fail,
  });

  const observerNames = (user.defaultObserverIds ?? [])
    .map((id) => allUsers.find((u) => u.id === id)?.name.split(' ')[0])
    .filter(Boolean)
    .join(', ');

  return (
    <li className={`admin-user-row px-4 py-3 sm:px-5 ${active ? '' : 'opacity-60'}`}>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <div className="flex min-w-0 flex-1 basis-60 items-center gap-3">
          <div className={`avatar h-9 w-9 text-[11px] ${getAvatarColor(user.name)}`}>{getInitials(user.name)}</div>
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <span className="truncate font-semibold text-slate-900">{user.name}</span>
              {!active && (
                <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-semibold uppercase text-slate-500">
                  Inactive
                </span>
              )}
            </div>
            <div className="truncate text-xs text-slate-500">{user.email}</div>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <select
            className="admin-action-btn cursor-pointer"
            value={user.role}
            disabled={updateMutation.isPending || locked || user.id === me?.id}
            onChange={(e) => updateMutation.mutate({ role: e.target.value as Role })}
            title="Role"
            aria-label={`Role for ${user.name}`}
          >
            {(main || locked) && <option value="super_admin">{ROLE_LABELS.super_admin}</option>}
            <option value="admin">{ROLE_LABELS.admin}</option>
            <option value="manager">{ROLE_LABELS.manager}</option>
            <option value="member">{ROLE_LABELS.member}</option>
          </select>
          {!locked && (
          <RowMenu>
            {(close) => (
              <>
                <MenuItem
                  disabled={!active || inviteMutation.isPending}
                  onClick={() => {
                    close();
                    inviteMutation.mutate();
                  }}
                >
                  <KeyIcon className="h-4 w-4 text-slate-400" />
                  Set-password link
                </MenuItem>
                <MenuItem
                  disabled={!active || loginMutation.isPending}
                  onClick={() => {
                    close();
                    loginMutation.mutate();
                  }}
                >
                  <LinkIcon className="h-4 w-4 text-slate-400" />
                  Login link
                </MenuItem>
                {main && (
                <>
                <div className="my-1 border-t border-slate-100" />
                <p className="px-2.5 pb-1 pt-0.5 text-[10px] font-semibold uppercase tracking-wide text-slate-400">
                  Move to team
                </p>
                {TEAM_ORDER.map((team) => (
                  <MenuItem
                    key={team}
                    disabled={team === user.team || updateMutation.isPending}
                    onClick={() => {
                      close();
                      updateMutation.mutate({ team });
                    }}
                  >
                    <span className={`h-2 w-2 rounded-full ${TEAM_DOT[team]}`} />
                    {TEAM_LABELS[team]}
                    {team === user.team && <CheckCircleIcon className="ml-auto h-4 w-4 text-slate-400" />}
                  </MenuItem>
                ))}
                </>
                )}
                <div className="my-1 border-t border-slate-100" />
                {active && (
                  <MenuItem
                    disabled={signOutMutation.isPending || signedOut}
                    onClick={() => {
                      close();
                      if (window.confirm(`Sign ${user.name} out on every device? They will need to log in again.`)) {
                        signOutMutation.mutate();
                      }
                    }}
                  >
                    {signedOut ? 'Signed out everywhere' : 'Sign out everywhere'}
                  </MenuItem>
                )}
                <MenuItem
                  danger={active}
                  disabled={updateMutation.isPending}
                  onClick={() => {
                    close();
                    if (active && !window.confirm(`Deactivate ${user.name}? They will not be able to sign in.`)) return;
                    updateMutation.mutate({ isActive: !active });
                  }}
                >
                  {active ? 'Deactivate' : 'Activate'}
                </MenuItem>
              </>
            )}
          </RowMenu>
          )}
        </div>
      </div>

      {user.team === 'finance' && (
        <div className="mt-2 pl-12 text-xs text-slate-500">
          {editingObservers ? (
            <div className="max-w-md">
              <UserMultiSelect
                label="Default observers"
                hint={`Added when ${user.name.split(' ')[0]} is the assignee of a new Finance task`}
                users={allUsers.filter((u) => u.id !== user.id && u.isActive !== false)}
                value={user.defaultObserverIds ?? []}
                onChange={(ids) => observersMutation.mutate(ids)}
              />
              <button
                type="button"
                className="mt-1.5 text-xs font-semibold text-[#1595c0] hover:underline"
                onClick={() => setEditingObservers(false)}
              >
                Done
              </button>
            </div>
          ) : (
            <button
              type="button"
              className="group inline-flex items-center gap-1.5 hover:text-slate-700"
              onClick={() => setEditingObservers(true)}
            >
              <span className="font-medium text-slate-400">Default observers:</span>
              <span>{observerNames || 'None'}</span>
              <PencilSquareIcon className="h-3.5 w-3.5 opacity-0 transition group-hover:opacity-100" />
            </button>
          )}
        </div>
      )}

      {link && (
        <div className="mt-2 flex flex-wrap items-center gap-2 pl-12">
          <span className="text-[10px] font-bold uppercase tracking-wider text-[#1a8fb8]">
            {link.type === 'invite' ? 'Set-password link' : 'Login link'}
          </span>
          <code className="min-w-0 max-w-md flex-1 truncate rounded-md bg-slate-50 px-2 py-1 text-xs text-slate-700 ring-1 ring-slate-200/80">
            {link.url}
          </code>
          <CopyButton text={link.url} label="Copy" />
          <button type="button" className="text-xs text-slate-400 hover:text-slate-600" onClick={() => setLink(null)}>
            Dismiss
          </button>
        </div>
      )}
      {error && <p className="mt-1.5 pl-12 text-xs text-red-600">{error}</p>}
    </li>
  );
}

export function AdminUsers() {
  const qc = useQueryClient();
  const { user: me } = useAuth();
  const main = isMainAdmin(me);
  const [showModal, setShowModal] = useState(false);
  const [newInviteUrl, setNewInviteUrl] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [teamFilter, setTeamFilter] = useState<Team | ''>('');
  const [status, setStatus] = useState<StatusFilter>('active');

  const { data: users = [], isLoading } = useQuery({
    queryKey: ['admin-users'],
    queryFn: api.listUsers,
  });

  const activeCount = users.filter((u) => u.isActive !== false).length;
  const inactiveCount = users.length - activeCount;

  const teamStats = useMemo(
    () =>
      TEAM_ORDER.map((team) => {
        const members = users.filter((u) => u.team === team && u.isActive !== false);
        return {
          team,
          count: members.length,
          leads: members.filter((u) => u.role !== 'member').length,
        };
      }),
    [users]
  );

  const visible = useMemo(() => {
    const q = search.trim().toLowerCase();
    return users
      .filter((u) => {
        if (status === 'active' && u.isActive === false) return false;
        if (status === 'inactive' && u.isActive !== false) return false;
        if (teamFilter && u.team !== teamFilter) return false;
        if (!q) return true;
        return u.name.toLowerCase().includes(q) || u.email.toLowerCase().includes(q);
      })
      .sort((a, b) => ROLE_ORDER[a.role] - ROLE_ORDER[b.role] || a.name.localeCompare(b.name));
  }, [users, search, teamFilter, status]);

  const sections = TEAM_ORDER.filter((t) => !teamFilter || t === teamFilter)
    .map((team) => ({ team, people: visible.filter((u) => u.team === team) }))
    .filter((s) => s.people.length > 0);

  const refresh = () => qc.invalidateQueries({ queryKey: ['admin-users'] });

  return (
    <div className="page-shell overflow-y-auto">
      <div className="mx-auto max-w-5xl">
        <div className="mb-5 flex flex-wrap items-end justify-between gap-4">
          <div className="min-w-0">
            <h1 className="text-2xl font-bold tracking-tight text-slate-900">Team & staff</h1>
            <p className="mt-1 text-sm text-slate-500">
              {main
                ? `${activeCount} active people across ${TEAM_ORDER.length} teams`
                : `${me?.team ? TEAM_LABELS[me.team] : 'Your team'} · ${activeCount} active people`}
              {inactiveCount > 0 ? ` · ${inactiveCount} inactive` : ''}
            </p>
          </div>
          <button
            type="button"
            className="btn-primary inline-flex shrink-0 items-center gap-2"
            onClick={() => setShowModal(true)}
          >
            <PlusIcon className="h-4 w-4" />
            Add user
          </button>
        </div>

        {/* Team cards double as the team filter (main admins see every team). */}
        {main && (
        <div className="mb-5 grid grid-cols-2 gap-2.5 lg:grid-cols-4">
          {teamStats.map(({ team, count, leads }) => {
            const selected = teamFilter === team;
            return (
              <button
                key={team}
                type="button"
                onClick={() => setTeamFilter(selected ? '' : team)}
                className={`card p-3.5 text-left transition hover:border-[#2fc6f6]/40 ${
                  selected ? 'border-[#2fc6f6] ring-2 ring-[#2fc6f6]/20' : ''
                }`}
              >
                <div className="flex items-center gap-2">
                  <span className={`h-2.5 w-2.5 rounded-full ${TEAM_DOT[team]}`} />
                  <span className="text-sm font-semibold text-slate-800">{TEAM_LABELS[team]}</span>
                </div>
                <div className="mt-2 flex items-baseline gap-1.5">
                  <span className="text-2xl font-bold tabular-nums text-slate-900">{count}</span>
                  <span className="text-xs text-slate-400">
                    {count === 1 ? 'person' : 'people'}
                    {leads > 0 ? ` · ${leads} lead${leads === 1 ? '' : 's'}` : ''}
                  </span>
                </div>
                <p className="mt-0.5 truncate text-[11px] text-slate-400">{TEAM_DESCRIPTIONS[team]}</p>
              </button>
            );
          })}
        </div>
        )}

        {newInviteUrl && (
          <LinkBanner title="New team member created" url={newInviteUrl} onDismiss={() => setNewInviteUrl(null)} />
        )}

        <div className="mb-4 flex flex-col gap-2.5 sm:flex-row sm:items-center sm:justify-between">
          <div className="relative min-w-0 flex-1 sm:max-w-xs">
            <MagnifyingGlassIcon className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <input
              type="search"
              className="input pl-9"
              placeholder="Search name or email…"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </div>
          <div className="flex items-center gap-2">
            {teamFilter && (
              <button
                type="button"
                className="inline-flex items-center gap-1 rounded-lg px-2 py-1.5 text-xs font-medium text-slate-500 hover:bg-slate-100"
                onClick={() => setTeamFilter('')}
              >
                <XMarkIcon className="h-3.5 w-3.5" />
                {TEAM_LABELS[teamFilter]}
              </button>
            )}
            <div className="flex gap-1 rounded-xl bg-white/70 p-1 ring-1 ring-slate-200/80">
              {(
                [
                  ['active', 'Active', activeCount],
                  ['inactive', 'Inactive', inactiveCount],
                  ['all', 'All', users.length],
                ] as const
              ).map(([id, label, n]) => (
                <button
                  key={id}
                  type="button"
                  onClick={() => setStatus(id)}
                  className={`rounded-lg px-3 py-1 text-sm font-medium transition ${
                    status === id
                      ? 'bg-white text-slate-900 shadow-sm ring-1 ring-slate-200/80'
                      : 'text-slate-500 hover:text-slate-800'
                  }`}
                >
                  {label}
                  <span className="ml-1.5 tabular-nums text-slate-400">{n}</span>
                </button>
              ))}
            </div>
          </div>
        </div>

        {isLoading ? (
          <div className="card flex items-center justify-center gap-3 p-12 text-sm text-slate-500">
            <div className="h-5 w-5 animate-spin rounded-full border-2 border-[#2fc6f6] border-t-transparent" />
            Loading team…
          </div>
        ) : sections.length === 0 ? (
          <div className="card flex flex-col items-center justify-center px-6 py-14 text-center">
            <UserGroupIcon className="h-10 w-10 text-slate-300" />
            <p className="mt-3 text-base font-semibold text-slate-800">No matching people</p>
            <p className="mt-1 text-sm text-slate-500">Try a different search, team or status.</p>
          </div>
        ) : (
          <div className="space-y-5">
            {sections.map(({ team, people }) => (
              <section key={team} className="card overflow-visible">
                <header className="flex items-center justify-between gap-3 border-b border-slate-100 px-4 py-2.5 sm:px-5">
                  <div className="flex items-center gap-2">
                    <span className={`h-2.5 w-2.5 rounded-full ${TEAM_DOT[team]}`} />
                    <h2 className="text-sm font-semibold text-slate-900">{TEAM_LABELS[team]}</h2>
                    <span className="text-xs tabular-nums text-slate-400">{people.length}</span>
                  </div>
                  <span className="hidden text-xs text-slate-400 sm:inline">{TEAM_DESCRIPTIONS[team]}</span>
                </header>
                <ul className="divide-y divide-slate-100">
                  {people.map((user) => (
                    <UserRow key={user.id} user={user} allUsers={users} onUpdated={refresh} />
                  ))}
                </ul>
              </section>
            ))}
          </div>
        )}
      </div>

      <AddUserModal open={showModal} onClose={() => setShowModal(false)} onCreated={setNewInviteUrl} />
    </div>
  );
}
