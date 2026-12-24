'use client';

import React, { useEffect, useState } from 'react';

export default function ConfirmModal({
  isOpen,
  message,
  description = '',
  confirmLabel = 'Confirm',
  cancelLabel = 'Cancel',
  showDontShowToday = false,
  dontShowTodayLabel = 'Do not show again today',
  onConfirm,
  onCancel,
}) {
  const [dontShowToday, setDontShowToday] = useState(false);

  useEffect(() => {
    if (!isOpen) return;
    const handleModalEsc = (e) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        setDontShowToday(false);
        onCancel?.();
      }
    };
    window.addEventListener('keydown', handleModalEsc);
    return () => window.removeEventListener('keydown', handleModalEsc);
  }, [isOpen, onCancel]);

  if (!isOpen) return null;

  const handleConfirm = () => {
    const checked = dontShowToday;
    setDontShowToday(false);
    onConfirm?.(checked);
  };

  const handleCancel = () => {
    setDontShowToday(false);
    onCancel?.();
  };

  return (
    <div
      data-modal="true"
      role="dialog"
      aria-modal="true"
      className="fixed inset-0 z-[100] flex items-center justify-center"
    >
      <div className="absolute inset-0 bg-[var(--background)]/60 backdrop-blur-sm" onClick={handleCancel}></div>
      <div className="relative bg-[var(--card-bg)] border border-[var(--strong-border)] rounded-2xl p-5 sm:p-8 max-w-sm w-full mx-4 shadow-2xl animate-fade-in-up">
        <h3 className="text-xl font-medium text-[var(--foreground)] mb-2 text-center tracking-wide">{message}</h3>
        {description && (
          <p className="text-sm text-[var(--muted-text)] mb-6 text-center leading-relaxed">{description}</p>
        )}
        {!description && <div className="mb-4" />}

        {showDontShowToday && (
          <label className="flex items-center justify-center gap-2.5 mb-6 cursor-pointer select-none text-sm text-[var(--foreground)]/85">
            <input
              type="checkbox"
              checked={dontShowToday}
              onChange={(e) => setDontShowToday(e.target.checked)}
              className="w-4 h-4 rounded border border-[var(--strong-border)] accent-[var(--heading-color)] cursor-pointer"
            />
            <span>{dontShowTodayLabel}</span>
          </label>
        )}

        <div className="flex flex-col gap-3">
          <button
            type="button"
            onClick={handleConfirm}
            className="w-full py-3 bg-[var(--card-bg)] dark:bg-[#262626] text-red-500 hover:bg-red-500 hover:text-white border border-red-500/40 hover:border-red-500 rounded-lg transition-all duration-300 font-semibold tracking-wide"
          >
            {confirmLabel}
          </button>
          <button
            type="button"
            onClick={handleCancel}
            className="w-full py-3 bg-[var(--card-bg)] dark:bg-[#262626] text-[var(--foreground)] hover:bg-[var(--foreground)] hover:text-[var(--background)] dark:hover:bg-[color-mix(in_srgb,var(--heading-color)_65%,#0b1220)] dark:hover:text-white border border-[var(--strong-border)] rounded-lg transition-all duration-300 font-semibold tracking-wide"
          >
            {cancelLabel}
          </button>
        </div>
      </div>
    </div>
  );
}
