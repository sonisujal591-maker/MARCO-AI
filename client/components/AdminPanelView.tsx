import React, { useEffect, useState } from 'react';
import {
  ArrowLeft,
  Ban,
  CheckCircle2,
  ClipboardList,
  Clock,
  KeyRound,
  MailPlus,
  ShieldAlert,
  Sparkles,
  Trash2,
  Users,
} from 'lucide-react';
import { UI_STRINGS } from '../../shared/i18n';
import type {
  AllowedEmailEntry,
  AuditLogEntry,
  UiLanguage,
  UserPublic,
  UserRole,
} from '../../shared/types';
import {
  addAdminAllowEmail,
  deleteAdminUser,
  fetchAdminAuditLogs,
  fetchAdminUsers,
  grantAdminUserPro,
  removeAdminAllowEmail,
  resetAdminUserPassword,
  setAdminUserDisabled,
} from '../services/api';

interface AdminPanelViewProps {
  currentUser: UserPublic;
  language?: UiLanguage;
  onClose: () => void;
  onBillingUpdated?: () => void;
}

export const AdminPanelView: React.FC<AdminPanelViewProps> = ({
  currentUser,
  language = 'en',
  onClose,
  onBillingUpdated,
}) => {
  const strings = UI_STRINGS[language];
  const [users, setUsers] = useState<UserPublic[]>([]);
  const [allowlist, setAllowlist] = useState<AllowedEmailEntry[]>([]);
  const [logs, setLogs] = useState<AuditLogEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [newEmail, setNewEmail] = useState('');
  const [newRole, setNewRole] = useState<UserRole>('user');
  const [addingEmail, setAddingEmail] = useState(false);

  const [confirmResetTarget, setConfirmResetTarget] = useState<UserPublic | null>(null);
  const [confirmDeleteTarget, setConfirmDeleteTarget] = useState<UserPublic | null>(null);
  const [proGrantTarget, setProGrantTarget] = useState<{ user: UserPublic; revoke: boolean } | null>(
    null
  );
  const [proGrantReason, setProGrantReason] = useState('');
  const [proGrantSaving, setProGrantSaving] = useState(false);

  const loadData = async () => {
    setLoading(true);
    try {
      const [uRes, lRes] = await Promise.all([fetchAdminUsers(), fetchAdminAuditLogs()]);
      setUsers(uRes.users);
      setAllowlist(uRes.allowlist);
      setLogs(lRes.logs);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load admin data.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadData();
  }, []);

  const flashNotice = (msg: string) => {
    setNotice(msg);
    setTimeout(() => setNotice(null), 3000);
  };

  const handleAddAllowEmail = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setAddingEmail(true);
    try {
      const res = await addAdminAllowEmail(newEmail.trim().toLowerCase(), newRole);
      setUsers(res.users);
      setAllowlist(res.allowlist);
      flashNotice(`Added ${newEmail.trim().toLowerCase()} to allow list.`);
      setNewEmail('');
      setNewRole('user');
      const lRes = await fetchAdminAuditLogs();
      setLogs(lRes.logs);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not add email to allow list.');
    } finally {
      setAddingEmail(false);
    }
  };

  const handleRemoveAllowEmail = async (email: string) => {
    setError(null);
    try {
      const res = await removeAdminAllowEmail(email);
      setUsers(res.users);
      setAllowlist(res.allowlist);
      flashNotice(`Removed ${email} from admin allow list.`);
      const lRes = await fetchAdminAuditLogs();
      setLogs(lRes.logs);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not remove email from allow list.');
    }
  };

  const handleToggleDisable = async (u: UserPublic) => {
    setError(null);
    try {
      await setAdminUserDisabled(u.id, !u.disabled);
      flashNotice(u.disabled ? `Enabled ${u.email}.` : `Disabled ${u.email}.`);
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update user status.');
    }
  };

  const handleResetPassword = async (u: UserPublic) => {
    setError(null);
    try {
      await resetAdminUserPassword(u.id);
      flashNotice(
        `Password cleared for ${u.email}. Active sessions revoked; user can now create a new password.`
      );
      setConfirmResetTarget(null);
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to reset user password.');
    }
  };

  const handleDeleteUser = async (u: UserPublic) => {
    setError(null);
    try {
      await deleteAdminUser(u.id);
      flashNotice(`Deleted account ${u.email}.`);
      setConfirmDeleteTarget(null);
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to delete user.');
    }
  };

  const handleSubmitProGrant = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!proGrantTarget) return;
    const reason = proGrantReason.trim();
    if (reason.length < 3) {
      setError('Please enter a reason (at least 3 characters) for the audit log.');
      return;
    }
    setError(null);
    setProGrantSaving(true);
    try {
      await grantAdminUserPro(proGrantTarget.user.id, reason, proGrantTarget.revoke);
      flashNotice(
        proGrantTarget.revoke
          ? `Revoked manual Pro plan for ${proGrantTarget.user.email}.`
          : `Granted Pro plan to ${proGrantTarget.user.email}.`
      );
      setProGrantTarget(null);
      setProGrantReason('');
      await loadData();
      onBillingUpdated?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not update subscription plan.');
    } finally {
      setProGrantSaving(false);
    }
  };

  return (
    <div className="flex-1 overflow-y-auto bg-[#F9F6F2] dark:bg-[#11100E] p-4 sm:p-8">
      <div className="max-w-5xl mx-auto space-y-6 pb-12">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={onClose}
              className="inline-flex items-center gap-1.5 rounded-xl border border-stone-300 dark:border-stone-700 px-3 py-1.5 text-xs font-medium text-stone-700 dark:text-stone-200 hover:border-[#E07A5F] cursor-pointer"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              <span>Back to chat</span>
            </button>
            <div>
              <h1 className="font-serif-display text-2xl font-medium text-stone-900 dark:text-[#F5EFE6]">
                MARCO AI Admin Panel
              </h1>
              <p className="text-xs text-stone-500 dark:text-stone-400">
                Manage allowlisted emails, user accounts, and audit logs. Private user chats and keys are never visible here.
              </p>
            </div>
          </div>
        </div>

        <div className="rounded-xl border border-[#E07A5F]/30 bg-[#E07A5F]/8 px-4 py-3 flex items-center gap-2.5 text-xs text-stone-700 dark:text-stone-300">
          <ShieldAlert className="w-4 h-4 text-[#E07A5F] shrink-0" />
          <span>
            Privacy boundary enforced: administrators can view only user email, role, password setup status, account status, and last login timestamp.
          </span>
        </div>

        {error && (
          <div
            role="alert"
            className="rounded-xl border border-red-500/35 bg-red-500/10 px-4 py-2.5 text-xs text-red-700 dark:text-red-300"
          >
            {error}
          </div>
        )}
        {notice && (
          <div className="rounded-xl border border-emerald-500/35 bg-emerald-500/10 px-4 py-2.5 text-xs text-emerald-700 dark:text-emerald-300">
            {notice}
          </div>
        )}

        {/* Add Email to Allow List */}
        <section className="rounded-2xl border border-stone-200 dark:border-stone-800 bg-white dark:bg-[#181512] p-5 space-y-4">
          <div className="flex items-center gap-2">
            <MailPlus className="w-4 h-4 text-[#E07A5F]" />
            <div>
              <h2 className="text-base font-semibold text-stone-900 dark:text-[#F5EFE6]">
                Allow List Emails
              </h2>
              <p className="text-xs text-stone-500 dark:text-stone-400">
                Add an email address so that person can create their own password on first sign in (alongside env ALLOWED_EMAILS).
              </p>
            </div>
          </div>

          <form onSubmit={handleAddAllowEmail} className="grid grid-cols-1 sm:grid-cols-4 gap-3">
            <input
              type="email"
              value={newEmail}
              onChange={(e) => setNewEmail(e.target.value)}
              placeholder="teammate@company.com"
              required
              className="sm:col-span-2 rounded-xl border border-stone-300 dark:border-stone-700 bg-stone-50 dark:bg-[#11100E] px-3 py-2 text-xs text-stone-900 dark:text-[#F5EFE6]"
            />
            <select
              value={newRole}
              onChange={(e) => setNewRole(e.target.value as UserRole)}
              className="rounded-xl border border-stone-300 dark:border-stone-700 bg-stone-50 dark:bg-[#11100E] px-3 py-2 text-xs text-stone-900 dark:text-[#F5EFE6]"
            >
              <option value="user">Role: user</option>
              <option value="admin">Role: admin</option>
            </select>
            <button
              type="submit"
              disabled={addingEmail}
              className="rounded-xl bg-[#E07A5F] hover:bg-[#cf6a4f] disabled:opacity-50 px-4 py-2 text-xs font-medium text-white cursor-pointer"
            >
              {addingEmail ? 'Adding...' : 'Add to Allow List'}
            </button>
          </form>

          {allowlist.length > 0 && (
            <div className="pt-2 space-y-1.5">
              <div className="text-[11px] font-medium uppercase tracking-wider text-stone-500 dark:text-stone-400">
                Current Allow List ({allowlist.length})
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                {allowlist.map((entry) => {
                  const isSelf = entry.email === currentUser.email;
                  return (
                    <div
                      key={entry.email}
                      className="flex items-center justify-between gap-2 rounded-xl border border-stone-200/80 dark:border-stone-800 bg-stone-50/70 dark:bg-[#12100E] px-3 py-2 text-xs"
                    >
                      <div className="min-w-0">
                        <div className="font-medium text-stone-900 dark:text-[#F5EFE6] truncate">
                          {entry.email}
                        </div>
                        <div className="text-[11px] text-stone-500 dark:text-stone-400 flex items-center gap-2">
                          <span>{entry.role}</span>
                          <span>•</span>
                          <span>{entry.source === 'env' ? 'ALLOWED_EMAILS env' : 'Admin list'}</span>
                          <span>•</span>
                          <span>{entry.hasPassword ? 'Password set' : 'Awaiting setup'}</span>
                        </div>
                      </div>
                      {entry.source === 'admin' && !isSelf && (
                        <button
                          type="button"
                          onClick={() => handleRemoveAllowEmail(entry.email)}
                          title="Remove from allow list"
                          className="p-1.5 rounded-lg text-stone-400 hover:text-red-500 hover:bg-red-500/10 cursor-pointer shrink-0"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </section>

        {/* User Roster */}
        <section className="rounded-2xl border border-stone-200 dark:border-stone-800 bg-white dark:bg-[#181512] p-5 space-y-4">
          <div className="flex items-center gap-2">
            <Users className="w-4 h-4 text-[#E07A5F]" />
            <h2 className="text-base font-semibold text-stone-900 dark:text-[#F5EFE6]">
              Users ({users.length})
            </h2>
          </div>

          {loading ? (
            <p className="text-xs text-stone-400">Loading users...</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-stone-200 dark:border-stone-800 text-stone-500">
                    <th className="py-2 pr-3 font-medium">Email</th>
                    <th className="py-2 px-3 font-medium">Role</th>
                    <th className="py-2 px-3 font-medium">Plan</th>
                    <th className="py-2 px-3 font-medium">Password</th>
                    <th className="py-2 px-3 font-medium">Status</th>
                    <th className="py-2 px-3 font-medium">Last Login</th>
                    <th className="py-2 pl-3 font-medium text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-stone-100 dark:divide-stone-800/70">
                  {users.map((u) => {
                    const isSelf = u.id === currentUser.id;
                    const plan = u.subscription?.plan || 'free';
                    const subStatus = u.subscription?.status || 'free';
                    return (
                      <tr key={u.id}>
                        <td className="py-2.5 pr-3 font-medium text-stone-900 dark:text-[#F5EFE6]">
                          {u.email}{' '}
                          {isSelf && (
                            <span className="text-[10px] text-[#E07A5F] font-semibold">(you)</span>
                          )}
                        </td>
                        <td className="py-2.5 px-3">
                          <span className="rounded px-1.5 py-0.5 text-[11px] bg-stone-200/70 dark:bg-stone-800">
                            {u.role}
                          </span>
                        </td>
                        <td className="py-2.5 px-3">
                          <span
                            title={u.subscription?.manualGrantReason || undefined}
                            className={`inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] font-medium uppercase ${
                              plan === 'pro'
                                ? 'bg-[#E07A5F]/15 text-[#c85d41] dark:text-[#f29f88]'
                                : 'bg-stone-200/70 dark:bg-stone-800 text-stone-600 dark:text-stone-300'
                            }`}
                          >
                            {plan} ({subStatus})
                          </span>
                        </td>
                        <td className="py-2.5 px-3">
                          {u.hasPassword ? (
                            <span className="inline-flex items-center gap-1 text-stone-700 dark:text-stone-300">
                              <CheckCircle2 className="w-3 h-3 text-emerald-500" />
                              Configured
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1 text-amber-600 dark:text-amber-400">
                              <Clock className="w-3 h-3" />
                              Awaiting setup
                            </span>
                          )}
                        </td>
                        <td className="py-2.5 px-3">
                          {u.disabled ? (
                            <span className="inline-flex items-center gap-1 text-red-500 font-medium">
                              <Ban className="w-3 h-3" />
                              Disabled
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1 text-emerald-600 dark:text-emerald-400 font-medium">
                              <CheckCircle2 className="w-3 h-3" />
                              Active
                            </span>
                          )}
                        </td>
                        <td className="py-2.5 px-3 text-stone-500 dark:text-stone-400 font-mono-code tabular-nums">
                          {u.lastLoginAt ? new Date(u.lastLoginAt).toLocaleString() : 'Never'}
                        </td>
                        <td className="py-2.5 pl-3 text-right">
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => {
                                setConfirmDeleteTarget(null);
                                setConfirmResetTarget(null);
                                setProGrantTarget({ user: u, revoke: plan === 'pro' });
                                setProGrantReason('');
                              }}
                              className="inline-flex items-center gap-1 rounded-lg border border-stone-200 dark:border-stone-700 px-2 py-1 hover:border-[#E07A5F] cursor-pointer"
                            >
                              <Sparkles className="w-3 h-3 text-[#E07A5F]" />
                              <span>{plan === 'pro' ? strings.revokePro : strings.grantPro}</span>
                            </button>
                            {!isSelf && (
                              <>
                                <button
                                  type="button"
                                  onClick={() => {
                                    setProGrantTarget(null);
                                    setConfirmDeleteTarget(null);
                                    setConfirmResetTarget(u);
                                  }}
                                  className="inline-flex items-center gap-1 rounded-lg border border-stone-200 dark:border-stone-700 px-2 py-1 hover:border-[#E07A5F] cursor-pointer"
                                >
                                  <KeyRound className="w-3 h-3" />
                                  <span>Reset password</span>
                                </button>
                                <button
                                  type="button"
                                  onClick={() => handleToggleDisable(u)}
                                  className="rounded-lg border border-stone-200 dark:border-stone-700 px-2 py-1 hover:border-[#E07A5F] cursor-pointer"
                                >
                                  {u.disabled ? 'Enable' : 'Disable'}
                                </button>
                                <button
                                  type="button"
                                  onClick={() => {
                                    setProGrantTarget(null);
                                    setConfirmResetTarget(null);
                                    setConfirmDeleteTarget(u);
                                  }}
                                  title="Delete user"
                                  className="p-1.5 rounded-lg text-stone-400 hover:text-red-500 hover:bg-red-500/10 cursor-pointer"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              </>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}

          {proGrantTarget && (
            <form
              onSubmit={handleSubmitProGrant}
              className="rounded-xl border border-[#E07A5F]/40 bg-[#E07A5F]/8 p-3.5 flex flex-wrap items-center justify-between gap-2 text-xs"
            >
              <span className="font-medium text-stone-800 dark:text-stone-200">
                {proGrantTarget.revoke ? strings.revokePro : strings.grantProTitle} for{' '}
                <strong>{proGrantTarget.user.email}</strong>:
              </span>
              <div className="flex flex-1 min-w-[240px] items-center gap-2">
                <input
                  type="text"
                  value={proGrantReason}
                  onChange={(e) => setProGrantReason(e.target.value)}
                  placeholder={strings.grantProPlaceholder}
                  required
                  minLength={3}
                  className="flex-1 rounded-lg border border-stone-300 dark:border-stone-700 bg-white dark:bg-[#11100E] px-2.5 py-1.5 text-xs text-stone-900 dark:text-[#F5EFE6]"
                />
                <button
                  type="submit"
                  disabled={proGrantSaving}
                  className="rounded-lg bg-[#E07A5F] px-3 py-1.5 font-medium text-white cursor-pointer disabled:opacity-50"
                >
                  {proGrantSaving
                    ? 'Saving...'
                    : proGrantTarget.revoke
                    ? strings.revokePro
                    : strings.grantPro}
                </button>
                <button
                  type="button"
                  onClick={() => setProGrantTarget(null)}
                  className="rounded-lg border border-stone-300 dark:border-stone-700 px-3 py-1.5 cursor-pointer"
                >
                  Cancel
                </button>
              </div>
            </form>
          )}

          {confirmResetTarget && (
            <div className="rounded-xl border border-[#E07A5F]/40 bg-[#E07A5F]/8 p-3.5 flex flex-wrap items-center justify-between gap-2 text-xs">
              <span>
                Clear password for <strong>{confirmResetTarget.email}</strong> and revoke active sessions? They will set a new password via &quot;Create your password&quot;.
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => handleResetPassword(confirmResetTarget)}
                  className="rounded-lg bg-[#E07A5F] px-3 py-1.5 font-medium text-white cursor-pointer"
                >
                  Confirm Reset
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmResetTarget(null)}
                  className="rounded-lg border border-stone-300 dark:border-stone-700 px-3 py-1.5 cursor-pointer"
                >
                  Cancel
                </button>
              </div>
            </div>
          )}

          {confirmDeleteTarget && (
            <div className="rounded-xl border border-red-500/40 bg-red-500/10 p-3.5 flex flex-wrap items-center justify-between gap-2 text-xs">
              <span>
                Permanently delete <strong>{confirmDeleteTarget.email}</strong> and all their saved chats and keys?
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => handleDeleteUser(confirmDeleteTarget)}
                  className="rounded-lg bg-red-600 px-3 py-1.5 font-medium text-white cursor-pointer"
                >
                  Confirm Delete
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmDeleteTarget(null)}
                  className="rounded-lg border border-stone-300 dark:border-stone-700 px-3 py-1.5 cursor-pointer"
                >
                  Cancel
                </button>
              </div>
            </div>
          )}
        </section>

        {/* Audit Log */}
        <section className="rounded-2xl border border-stone-200 dark:border-stone-800 bg-white dark:bg-[#181512] p-5 space-y-4">
          <div className="flex items-center gap-2">
            <ClipboardList className="w-4 h-4 text-[#E07A5F]" />
            <h2 className="text-base font-semibold text-stone-900 dark:text-[#F5EFE6]">
              Admin Audit Log
            </h2>
          </div>

          <div className="max-h-72 overflow-y-auto space-y-2">
            {logs.length === 0 ? (
              <p className="text-xs text-stone-400">No audit entries yet.</p>
            ) : (
              logs.map((entry) => (
                <div
                  key={entry.id}
                  className="rounded-xl border border-stone-100 dark:border-stone-800/80 bg-stone-50/70 dark:bg-[#12100E] px-3 py-2 text-xs flex flex-wrap items-center justify-between gap-2"
                >
                  <div>
                    <span className="font-semibold text-[#E07A5F]">{entry.action}</span>{' '}
                    <span className="text-stone-700 dark:text-stone-300">
                      by <strong>{entry.actorEmail}</strong>
                      {entry.targetEmail ? ` → ${entry.targetEmail}` : ''}
                    </span>
                    <div className="text-[11px] text-stone-500 dark:text-stone-400">
                      {entry.details}
                    </div>
                  </div>
                  <span className="text-[11px] text-stone-400 font-mono-code tabular-nums">
                    {new Date(entry.createdAt).toLocaleString()}
                  </span>
                </div>
              ))
            )}
          </div>
        </section>
      </div>
    </div>
  );
};
