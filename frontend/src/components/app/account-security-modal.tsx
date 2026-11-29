import React, { useState } from 'react';
import { Modal } from '@/components/app/modal';
import { Tip } from '@/components/app/tip';
import { useDiscardGuard } from '@/components/app/confirm-dialog';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Field, FieldLabel } from '@/components/ui/field';
import { InputGroup, InputGroupAddon, InputGroupButton, InputGroupInput } from '@/components/ui/input-group';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Spinner } from '@/components/ui/spinner';
import { useAuth } from '@/lib/auth';
import { errorMessage } from '@/lib/api';
import { toast } from 'sonner';
import { AlertCircle, Eye, EyeOff, KeyRound, ShieldCheck } from 'lucide-react';

interface AccountSecurityModalProps {
  open: boolean;
  onClose: () => void;
}

const ROLE_LABEL = {
  ADMIN: 'Admin',
  CUSTODIAN: 'Custodian',
  INSTRUCTOR: 'Instructor',
  STUDENT: 'Student',
} as const;

export const AccountSecurityModal: React.FC<AccountSecurityModalProps> = ({ open, onClose }) => {
  const { user, changePassword } = useAuth();
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPasswords, setShowPasswords] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const resetForm = () => {
    setCurrentPassword('');
    setNewPassword('');
    setConfirmPassword('');
    setShowPasswords(false);
    setError(null);
  };

  const handleClose = () => {
    if (busy) return;
    resetForm();
    onClose();
  };
  const guard = useDiscardGuard(!!(currentPassword || newPassword || confirmPassword), handleClose);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    if (!currentPassword) {
      setError('Enter your current password.');
      return;
    }
    if (newPassword.length < 8) {
      setError('The new password must be at least 8 characters.');
      return;
    }
    if (newPassword === currentPassword) {
      setError('The new password must differ from your current password.');
      return;
    }
    if (newPassword !== confirmPassword) {
      setError('The two new passwords do not match.');
      return;
    }

    setBusy(true);
    try {
      await changePassword(currentPassword, newPassword);
      toast.success('Password updated');
      resetForm();
      onClose();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  if (!user) return null;

  const rfidBadge = user.rfid_blocked_at
    ? { label: 'Blocked', cls: 'bg-status-red-bg text-status-red-text border-status-red-dot/30' }
    : user.has_rfid
    ? { label: 'Bound', cls: 'bg-status-teal-bg text-status-teal-text border-status-teal-dot/30' }
    : { label: 'Unbound', cls: 'bg-status-amber-bg text-status-amber-text border-status-amber-dot/30' };

  return (
    <Modal
      isOpen={open}
      onClose={() => !busy && guard.requestClose()}
      title="Account & Security"
      subtitle="View your verified account details and update your password."
      maxWidth="sm:max-w-md"
    >
      {guard.dialog}
      <div className="space-y-5 text-xs">
        {/* Read-only profile summary */}
        <section className="space-y-2.5">
          <div className="flex items-center justify-between">
            <h3 className="flex items-center gap-1.5 font-semibold uppercase tracking-wider text-ink-muted">
              <ShieldCheck className="size-3.5" />
              Profile Details
            </h3>
            <Badge variant="outline" className="text-[11px] font-mono">
              {ROLE_LABEL[user.role]}
            </Badge>
          </div>

          <div className="rounded-xl border border-hairline bg-surface-low/60 p-3 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <span className="text-ink-muted">Name</span>
              <span className="font-semibold text-ink text-right">{user.full_name}</span>
            </div>
            <div className="flex items-center justify-between gap-2">
              <span className="text-ink-muted">Email</span>
              <span className="font-mono text-ink text-right truncate">{user.email}</span>
            </div>

            {user.role === 'STUDENT' && (
              <>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-ink-muted">Student ID</span>
                  <span className="font-mono text-ink">{user.student_id ?? '—'}</span>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-ink-muted">RFID Card</span>
                  <Badge variant="outline" className={`text-[11px] font-mono ${rfidBadge.cls}`}>
                    {rfidBadge.label}
                  </Badge>
                </div>
                <div className="flex items-start justify-between gap-2">
                  <span className="text-ink-muted pt-0.5">Sections</span>
                  <div className="flex flex-wrap justify-end gap-1">
                    {user.sections.length > 0 ? (
                      user.sections.map((sec) => (
                        <Badge key={sec.id} variant="secondary" className="text-[11px] font-mono">
                          {sec.name}
                        </Badge>
                      ))
                    ) : (
                      <span className="text-ink-muted italic">Unbound</span>
                    )}
                  </div>
                </div>
              </>
            )}
          </div>

          <p className="text-[11px] text-ink-muted">
            Identity, section, and RFID card details are managed by your laboratory custodian.
          </p>
        </section>

        {/* Change Password Form */}
        <section className="space-y-3 pt-4 border-t border-hairline">
          <h3 className="flex items-center gap-1.5 font-semibold uppercase tracking-wider text-ink-muted">
            <KeyRound className="size-3.5" />
            Change Password
          </h3>

          <form onSubmit={handleSubmit} className="space-y-3">
            <Field className="gap-1">
              <FieldLabel htmlFor="acct-current-pw" className="text-xs font-medium text-ink-secondary">
                Current password
              </FieldLabel>
              <InputGroup className="h-9 bg-surface border-outline rounded-lg">
                <InputGroupInput
                  id="acct-current-pw"
                  type={showPasswords ? 'text' : 'password'}
                  autoComplete="current-password"
                  aria-invalid={Boolean(error)}
                  aria-describedby={error ? 'acct-pw-error' : undefined}
                  value={currentPassword}
                  onChange={(e) => setCurrentPassword(e.target.value)}
                  className="text-xs text-ink"
                />
                <InputGroupAddon align="inline-end">
                  <Tip label={showPasswords ? 'Hide passwords' : 'Show passwords'}>
                    <InputGroupButton
                      size="icon-sm"
                      aria-label={showPasswords ? 'Hide passwords' : 'Show passwords'}
                      onClick={() => setShowPasswords((v) => !v)}
                      className="text-ink-muted hover:text-ink"
                    >
                      {showPasswords ? <EyeOff className="size-3.5" /> : <Eye className="size-3.5" />}
                    </InputGroupButton>
                  </Tip>
                </InputGroupAddon>
              </InputGroup>
            </Field>

            <Field className="gap-1">
              <FieldLabel htmlFor="acct-new-pw" className="text-xs font-medium text-ink-secondary">
                New password
              </FieldLabel>
              <InputGroup className="h-9 bg-surface border-outline rounded-lg">
                <InputGroupInput
                  id="acct-new-pw"
                  type={showPasswords ? 'text' : 'password'}
                  autoComplete="new-password"
                  placeholder="At least 8 characters"
                  aria-invalid={Boolean(error)}
                  aria-describedby={error ? 'acct-pw-error' : undefined}
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  className="text-xs text-ink placeholder:text-ink-muted"
                />
              </InputGroup>
            </Field>

            <Field className="gap-1">
              <FieldLabel htmlFor="acct-confirm-pw" className="text-xs font-medium text-ink-secondary">
                Confirm new password
              </FieldLabel>
              <InputGroup className="h-9 bg-surface border-outline rounded-lg">
                <InputGroupInput
                  id="acct-confirm-pw"
                  type={showPasswords ? 'text' : 'password'}
                  autoComplete="new-password"
                  aria-invalid={Boolean(error)}
                  aria-describedby={error ? 'acct-pw-error' : undefined}
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  className="text-xs text-ink"
                />
              </InputGroup>
            </Field>

            {error && (
              <Alert id="acct-pw-error" variant="destructive" role="alert" className="py-2 px-3">
                <AlertCircle className="size-3.5 shrink-0" />
                <AlertDescription className="text-xs">{error}</AlertDescription>
              </Alert>
            )}

            <div
              className={
                user.role === 'STUDENT'
                  ? 'flex flex-col-reverse gap-2 pt-1'
                  : 'flex flex-col-reverse gap-2 pt-1 sm:flex-row sm:justify-end'
              }
            >
              <Button
                type="button"
                variant="subtle"
                size="sm"
                onClick={guard.requestClose}
                disabled={busy}
                className={user.role === 'STUDENT' ? 'w-full h-10' : 'w-full sm:w-auto'}
              >
                Cancel
              </Button>
              <Button
                type="submit"
                variant="primary"
                size="sm"
                disabled={busy}
                className={user.role === 'STUDENT' ? 'w-full h-10' : 'w-full sm:w-auto'}
              >
                {busy && <Spinner className="w-3.5 h-3.5 mr-1" />}
                Update password
              </Button>
            </div>
          </form>
        </section>
      </div>
    </Modal>
  );
};
