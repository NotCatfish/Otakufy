"use client";

import { useState } from 'react';
import localforage from 'localforage';
import { supabase } from '../../auth/frontend/supabaseClient';

/**
 * GDPR Data Rights card and final confirmation modal for permanent account deletion.
 */
export default function GdprAccountSection({
  session,
  hasPassword,
  pendingDeleteToken,
  setPendingDeleteToken,
  showDeleteConfirmModal,
  setShowDeleteConfirmModal,
  t,
}) {
  const [exportingData, setExportingData] = useState(false);
  const [deletingAccount, setDeletingAccount] = useState(false);
  const [requestingDeleteEmail, setRequestingDeleteEmail] = useState(false);
  const [deleteConfirmText, setDeleteConfirmText] = useState('');
  const [deletePassword, setDeletePassword] = useState('');
  const [gdprMessage, setGdprMessage] = useState('');
  const [gdprStatusType, setGdprStatusType] = useState('idle');

  const handleExport = async () => {
    try {
      setExportingData(true);
      setGdprMessage('');
      setGdprStatusType('idle');
      const res = await fetch('/api/account/export', {
        headers: { Authorization: `Bearer ${session.access_token}` },
      });
      if (!res.ok) throw new Error('Export failed');
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'otakufy-data-export.json';
      a.click();
      URL.revokeObjectURL(url);
      setGdprMessage('Data export downloaded.');
      setGdprStatusType('success');
    } catch {
      setGdprMessage('Could not export data right now.');
      setGdprStatusType('error');
    } finally {
      setExportingData(false);
    }
  };

  const handleRequestDeletion = async () => {
    try {
      setRequestingDeleteEmail(true);
      setGdprMessage('');
      setGdprStatusType('idle');
      const res = await fetch('/api/account/delete/request', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Requested-With': 'XMLHttpRequest',
          Authorization: `Bearer ${session.access_token}`,
        },
        body: JSON.stringify({
          confirmText: deleteConfirmText,
          ...(hasPassword ? { currentPassword: deletePassword } : {}),
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.success) {
        throw new Error(data.error || 'Could not send deletion verification email.');
      }
      setDeleteConfirmText('');
      setDeletePassword('');
      setGdprMessage(
        data.message || 'Verification email sent! Click the link in your inbox to open the final deletion confirmation.'
      );
      setGdprStatusType('success');
    } catch (err) {
      setGdprMessage(err.message || 'Could not initiate account deletion right now.');
      setGdprStatusType('error');
    } finally {
      setRequestingDeleteEmail(false);
    }
  };

  const handleConfirmDeletion = async () => {
    try {
      setDeletingAccount(true);
      setGdprMessage('');
      setGdprStatusType('idle');
      const res = await fetch('/api/account/delete', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Requested-With': 'XMLHttpRequest',
          Authorization: `Bearer ${session.access_token}`,
        },
        body: JSON.stringify({
          deletionToken: pendingDeleteToken,
          acknowledgedPermanentLoss: true,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.success) {
        throw new Error(data.error || 'Deletion failed.');
      }
      await supabase.auth.signOut().catch(() => {});
      await localforage.clear().catch(() => {});
      localStorage.clear();
      sessionStorage.clear();
      window.location.href = '/login';
    } catch (err) {
      setGdprMessage(err.message || 'Could not delete account right now.');
      setGdprStatusType('error');
    } finally {
      setDeletingAccount(false);
    }
  };

  return (
    <>
      <div className="bg-[var(--surface)] border border-[var(--strong-border)] rounded-2xl p-6 sm:p-8 shadow-xl space-y-5">
        <div>
          <h2 className="text-[22px] font-bold text-white">{t('Privacy & Data Rights (GDPR)')}</h2>
          <p className="text-[16px] text-white/50 mt-1">
            {t('Download a portable JSON copy of your profile and study telemetry, or permanently delete your account.')}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <button
            type="button"
            disabled={exportingData}
            onClick={handleExport}
            className="px-4 py-2.5 rounded-xl bg-white/10 hover:bg-white/15 border border-[var(--strong-border)] text-xs font-semibold uppercase tracking-wider text-white transition-colors disabled:opacity-50"
          >
            {exportingData ? t('Exporting...') : t('Export My Data (JSON)')}
          </button>
        </div>

        <div className="pt-4 border-t border-[var(--strong-border)] space-y-3">
          <p className="text-[15px] font-medium text-[var(--danger-text)]">
            {t('Permanent Account Deletion: Type DELETE below to receive a verification email. Clicking the link opens a final confirmation before permanent erasure.')}
          </p>
          <div className="flex flex-col sm:flex-row gap-3">
            <input
              type="text"
              value={deleteConfirmText}
              onChange={(e) => setDeleteConfirmText(e.target.value)}
              placeholder="Type DELETE to confirm"
              className="flex-1 bg-[var(--input-bg)] border border-[var(--strong-border)] rounded-xl px-4 py-2 text-sm text-white focus:outline-none"
            />
            {hasPassword && (
              <input
                type="password"
                value={deletePassword}
                onChange={(e) => setDeletePassword(e.target.value)}
                placeholder="Current password"
                autoComplete="current-password"
                className="flex-1 bg-[var(--input-bg)] border border-[var(--strong-border)] rounded-xl px-4 py-2 text-sm text-white focus:outline-none"
              />
            )}
            <button
              type="button"
              disabled={requestingDeleteEmail || deleteConfirmText !== 'DELETE' || (hasPassword && !deletePassword)}
              onClick={handleRequestDeletion}
              className="px-4 py-2 rounded-xl bg-[var(--danger-btn-bg)] hover:bg-[var(--danger-btn-bg-hover)] border border-[var(--danger-btn-border)] text-xs font-semibold uppercase tracking-wider text-[var(--danger-btn-text)] transition-colors disabled:opacity-85 disabled:cursor-not-allowed cursor-pointer"
            >
              {requestingDeleteEmail ? t('Sending Verification...') : t('Send Deletion Email')}
            </button>
          </div>
          {gdprMessage && (
            <p
              className={`text-xs font-medium ${
                gdprStatusType === 'success' ? 'text-[var(--status-active-text)]' : 'text-[var(--danger-text)]'
              }`}
            >
              {gdprMessage}
            </p>
          )}
        </div>
      </div>

      {showDeleteConfirmModal && pendingDeleteToken && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="confirm-delete-modal-title"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-sm p-4"
        >
          <div className="w-full max-w-md rounded-2xl bg-[var(--surface)] border border-[var(--danger-btn-border)] p-6 shadow-2xl space-y-5">
            <div className="space-y-2">
              <h2 id="confirm-delete-modal-title" className="text-lg font-bold text-white">
                {t('Confirm Permanent Account Deletion')}
              </h2>
              <div className="p-3.5 rounded-xl bg-[var(--danger-btn-bg)] border border-[var(--danger-btn-border)]">
                <p className="text-xs font-medium leading-relaxed text-[var(--danger-text)]">
                  {t(
                    'Deletion takes place immediately upon confirmation. Are you sure? Once confirmed, your profile, uploaded avatars, progression milestones, XP, friends list, and study data will be permanently erased and cannot be retrieved after this.'
                  )}
                </p>
              </div>
            </div>

            {gdprMessage && gdprStatusType === 'error' && (
              <p className="text-[15px] font-medium text-[var(--danger-text)]">{gdprMessage}</p>
            )}

            <div className="flex items-center justify-end gap-3 pt-1">
              <button
                type="button"
                disabled={deletingAccount}
                onClick={() => {
                  setShowDeleteConfirmModal(false);
                  setPendingDeleteToken(null);
                  setGdprMessage('');
                  setGdprStatusType('idle');
                }}
                className="px-4 py-2 rounded-xl border border-[var(--strong-border)] text-xs font-semibold text-white/80 hover:text-white transition-colors disabled:opacity-50 cursor-pointer"
              >
                {t('Cancel')}
              </button>
              <button
                type="button"
                disabled={deletingAccount}
                onClick={handleConfirmDeletion}
                className="px-4 py-2 rounded-xl bg-[var(--danger-btn-bg)] hover:bg-[var(--danger-btn-bg-hover)] border border-[var(--danger-btn-border)] text-xs font-semibold uppercase tracking-wider text-[var(--danger-btn-text)] transition-colors disabled:opacity-65 cursor-pointer"
              >
                {deletingAccount ? t('Deleting...') : t('Permanently Delete Account')}
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
