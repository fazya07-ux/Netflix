import {useRef, useState, type FormEvent} from 'react';
import {
  CheckCircle2,
  Download,
  Lock,
  RefreshCw,
  ShieldCheck,
  Unlock,
  Upload,
} from 'lucide-react';
import type {WatchVaultStatus} from '../types';

interface WatchVaultCardProps {
  vaultStatus: WatchVaultStatus | null;
  vaultUnlocked: boolean;
  vaultBusy: boolean;
  vaultError: string | null;
  lastSyncedAt: number | null;
  watchedFileCount: number;
  onClaimVault: (passphrase: string) => Promise<void>;
  onUnlockVault: (passphrase: string) => Promise<void>;
  onLockVault: () => void;
  onSyncNow: () => Promise<void>;
  onExportBackup: () => void;
  onImportBackup: (file: File) => Promise<void>;
}

export function WatchVaultCard({
  vaultStatus,
  vaultUnlocked,
  vaultBusy,
  vaultError,
  lastSyncedAt,
  watchedFileCount,
  onClaimVault,
  onUnlockVault,
  onLockVault,
  onSyncNow,
  onExportBackup,
  onImportBackup,
}: WatchVaultCardProps) {
  const [passphrase, setPassphrase] = useState('');
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    const cleaned = passphrase.trim();
    if (!cleaned) return;
    if (vaultStatus?.mode === 'unclaimed') {
      await onClaimVault(cleaned);
    } else {
      await onUnlockVault(cleaned);
    }
    setPassphrase('');
  };

  return (
    <section className="rounded-2xl border border-[#27272E] bg-[#141417] p-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="flex items-start gap-3">
          <div className="mt-0.5 flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-[#27272E] bg-[#1C1C21] text-rose-400">
            {vaultUnlocked ? (
              <ShieldCheck className="h-5 w-5 text-emerald-400" aria-hidden="true" />
            ) : (
              <Lock className="h-5 w-5" aria-hidden="true" />
            )}
          </div>
          <div>
            <h3 className="text-lg font-semibold text-white">Watch History Vault</h3>
            <p className="mt-1 max-w-2xl text-xs leading-relaxed text-zinc-400">
              {vaultUnlocked
                ? `Unlocked for this tab. ${watchedFileCount} watched ${watchedFileCount === 1 ? 'file' : 'files'} and preferences sync silently to your server vault so app updates never wipe your history.`
                : vaultStatus?.mode === 'unclaimed'
                  ? 'Set a passphrase once to protect and persist your watched files across app updates. Setting WATCH_HISTORY_SECRET in Secrets or .env overrides it automatically.'
                  : vaultStatus?.hasSavedHistory
                    ? `Protected vault with ${vaultStatus.watchedFileCount} saved watched ${vaultStatus.watchedFileCount === 1 ? 'file' : 'files'}. Enter your passphrase to restore and sync.`
                    : 'Enter your passphrase to unlock server-side persistence across app updates.'}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={onExportBackup}
            className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border border-[#27272E] bg-[#1C1C21] px-3 py-1.5 text-xs font-medium text-zinc-200 transition-colors hover:border-zinc-500 hover:text-white cursor-pointer"
          >
            <Download className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Export Backup</span>
          </button>
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border border-[#27272E] bg-[#1C1C21] px-3 py-1.5 text-xs font-medium text-zinc-200 transition-colors hover:border-zinc-500 hover:text-white cursor-pointer"
          >
            <Upload className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Import Backup</span>
          </button>
          <input
            ref={fileInputRef}
            type="file"
            accept="application/json,.json"
            className="hidden"
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file) {
                void onImportBackup(file);
              }
              e.currentTarget.value = '';
            }}
          />
        </div>
      </div>

      {vaultUnlocked ? (
        <div className="mt-5 flex flex-wrap items-center justify-between gap-4 border-t border-[#27272E] pt-5">
          <div className="flex flex-wrap items-center gap-2.5 text-xs text-zinc-300">
            <CheckCircle2 className="h-4 w-4 text-emerald-400" aria-hidden="true" />
            <span className="font-medium text-emerald-300">Syncing to server vault</span>
            {lastSyncedAt && (
              <span className="font-mono text-zinc-500">
                Last saved{' '}
                {new Date(lastSyncedAt).toLocaleTimeString(undefined, {
                  hour: '2-digit',
                  minute: '2-digit',
                })}
              </span>
            )}
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={vaultBusy}
              onClick={() => void onSyncNow()}
              className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border border-[#27272E] bg-[#1C1C21] px-3.5 py-1.5 text-xs font-medium text-white transition-colors hover:border-zinc-500 disabled:opacity-50 cursor-pointer"
            >
              <RefreshCw
                className={`h-3.5 w-3.5 ${vaultBusy ? 'animate-spin' : ''}`}
                aria-hidden="true"
              />
              <span>Sync Now</span>
            </button>
            <button
              type="button"
              onClick={onLockVault}
              className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border border-[#27272E] bg-[#0A0A0C] px-3.5 py-1.5 text-xs font-medium text-zinc-300 transition-colors hover:border-rose-500/50 hover:text-white cursor-pointer"
            >
              <Lock className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Lock Vault</span>
            </button>
          </div>
        </div>
      ) : (
        <form
          onSubmit={(e) => void handleSubmit(e)}
          className="mt-5 flex flex-col gap-3 border-t border-[#27272E] pt-5 sm:flex-row sm:items-center"
        >
          <input
            type="password"
            value={passphrase}
            onChange={(e) => setPassphrase(e.target.value)}
            placeholder={
              vaultStatus?.mode === 'unclaimed'
                ? 'Create a vault passphrase (min 6 chars)'
                : vaultStatus?.mode === 'env_secret'
                  ? 'Enter your WATCH_HISTORY_SECRET'
                  : 'Enter your vault passphrase'
            }
            autoComplete={vaultStatus?.mode === 'unclaimed' ? 'new-password' : 'current-password'}
            className="min-h-[42px] flex-1 rounded-lg border border-[#27272E] bg-[#0A0A0C] px-3.5 py-2 text-sm text-white placeholder:text-zinc-500 focus:border-[#E11D48] focus:outline-none"
          />
          <button
            type="submit"
            disabled={vaultBusy || passphrase.trim().length === 0}
            className="inline-flex min-h-[42px] shrink-0 items-center justify-center gap-2 rounded-lg bg-[#E11D48] px-5 py-2 text-sm font-semibold text-white transition-colors hover:bg-[#F43F5E] disabled:opacity-50 cursor-pointer"
          >
            <Unlock className="h-4 w-4" aria-hidden="true" />
            <span>
              {vaultBusy
                ? 'Checking...'
                : vaultStatus?.mode === 'unclaimed'
                  ? 'Set Vault Passphrase'
                  : 'Unlock Vault'}
            </span>
          </button>
        </form>
      )}

      {vaultError && (
        <p className="mt-3 rounded-lg border border-rose-500/35 bg-rose-500/10 px-3 py-2 text-xs text-rose-200">
          {vaultError}
        </p>
      )}
    </section>
  );
}
