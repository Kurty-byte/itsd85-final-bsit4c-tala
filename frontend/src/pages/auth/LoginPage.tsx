import React, { useState } from 'react';
import { Tip } from '@/components/app/tip';
import { Navigate } from 'react-router';
import { useAuth } from '../../lib/auth';
import { errorMessage } from '../../lib/api';
import type { Role } from '../../types/api';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { InputGroup, InputGroupAddon, InputGroupButton, InputGroupInput } from '@/components/ui/input-group';
import { Field, FieldLabel } from '@/components/ui/field';
import {
  Card,
  CardContent,
} from '@/components/ui/card';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Spinner } from '@/components/ui/spinner';
import { AlertCircle, Eye, EyeOff } from 'lucide-react';

const HOME: Record<Role, string> = { STUDENT: '/student', INSTRUCTOR: '/instructor', CUSTODIAN: '/custodian', ADMIN: '/admin' };

export const LoginPage: React.FC = () => {
  const { user, login, changePassword } = useAuth();

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [showNewPasswords, setShowNewPasswords] = useState(false);

  // A freshly created account must set its own password before going anywhere.
  const needsPassword = Boolean(user?.must_change_password);

  const run = async (fn: () => Promise<unknown>) => {
    setError('');
    setBusy(true);
    try {
      await fn();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const handleSetPassword = (e: React.FormEvent) => {
    e.preventDefault();
    if (newPassword.length < 8) return setError('The new password must be at least 8 characters.');
    if (newPassword !== confirmPassword) return setError('The two passwords do not match.');
    void run(() => changePassword(currentPassword, newPassword));
  };

  const handleStandardLogin = (e: React.FormEvent) => {
    e.preventDefault();
    if (!email || !password) return setError('Please provide your university email and password.');
    void run(() => login(email, password));
  };

  if (user && !needsPassword) return <Navigate to={HOME[user.role]} replace />;

  return (
    <div className="min-h-dvh bg-canvas flex flex-col p-4 sm:p-6 lg:p-8 font-sans">
      {/* Top Bar */}
      <header className="max-w-6xl w-full mx-auto flex items-center justify-between pb-6 border-b border-hairline">
        <div className="flex items-center gap-3.5">
          <img src="/logo.png" alt="Tala logo" className="size-14 rounded-xl object-contain shadow-xs" />

          <div>
            <h1 className="font-display font-bold text-2xl text-ink tracking-tight">Tala</h1>
            <p className="text-sm text-ink-muted -mt-0.5">RFID Lab Attendance & Seat Mapping</p>
          </div>
        </div>

      </header>

      {/* Main Login Frame */}
      <main className="max-w-md w-full mx-auto my-8 sm:my-auto space-y-6">
        <div className="text-center space-y-1.5">
          <h2 className="font-display font-bold text-2xl sm:text-3xl text-ink tracking-tight">
            {needsPassword ? 'Set a new password' : 'Sign in'}
          </h2>
          <p className="text-[13px] text-ink-secondary">
            {needsPassword
              ? 'Your account was created with a temporary password. Choose your own to continue.'
              : 'Use your university account.'}
          </p>
        </div>

        {needsPassword && (
          <Card className="border border-hairline shadow-md ring-0 py-0 gap-0 overflow-hidden">
            <CardContent className="p-6">
              <form onSubmit={handleSetPassword} className="space-y-3.5">
                <Field className="gap-1">
                  <FieldLabel htmlFor="current-password" className="text-xs font-medium text-ink-secondary">Current (temporary) password</FieldLabel>
                  <InputGroup className="h-11 sm:h-9 bg-surface border-outline rounded-lg">
                    <InputGroupInput
                      id="current-password"
                      type={showNewPasswords ? 'text' : 'password'}
                      autoComplete="current-password"
                      aria-invalid={Boolean(error)}
                      aria-describedby={error ? 'set-password-error' : undefined}
                      value={currentPassword}
                      onChange={(e) => setCurrentPassword(e.target.value)}
                      className="text-base sm:text-sm text-ink placeholder:text-ink-muted"
                    />
                    <InputGroupAddon align="inline-end">
                      <Tip label={showNewPasswords ? 'Hide passwords' : 'Show passwords'}>
                        <InputGroupButton
                          size="icon-sm"
                          aria-label={showNewPasswords ? 'Hide passwords' : 'Show passwords'}
                          onClick={() => setShowNewPasswords((v) => !v)}
                          className="text-ink-muted hover:text-ink"
                        >
                          {showNewPasswords ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
                        </InputGroupButton>
                      </Tip>
                    </InputGroupAddon>
                  </InputGroup>
                </Field>
                <Field className="gap-1">
                  <FieldLabel htmlFor="new-password" className="text-xs font-medium text-ink-secondary">New password</FieldLabel>
                  <Input
                    id="new-password"
                    type={showNewPasswords ? 'text' : 'password'}
                    autoComplete="new-password"
                    aria-invalid={Boolean(error)}
                    aria-describedby={error ? 'set-password-error' : undefined}
                    value={newPassword}
                    onChange={(e) => setNewPassword(e.target.value)}
                    className="w-full h-11 sm:h-9 px-3 text-base sm:text-sm bg-surface border-outline rounded-lg text-ink"
                  />
                </Field>
                <Field className="gap-1">
                  <FieldLabel htmlFor="confirm-password" className="text-xs font-medium text-ink-secondary">Confirm password</FieldLabel>
                  <Input
                    id="confirm-password"
                    type={showNewPasswords ? 'text' : 'password'}
                    autoComplete="new-password"
                    aria-invalid={Boolean(error)}
                    aria-describedby={error ? 'set-password-error' : undefined}
                    value={confirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                    className="w-full h-11 sm:h-9 px-3 text-base sm:text-sm bg-surface border-outline rounded-lg text-ink"
                  />
                </Field>
                {error && (
                  <Alert id="set-password-error" variant="destructive" role="alert" className="py-2.5 px-3">
                    <AlertCircle className="size-4 shrink-0" />
                    <AlertDescription className="text-xs leading-relaxed">{error}</AlertDescription>
                  </Alert>
                )}
                <Button type="submit" variant="primary" size="lg" className="w-full h-11 sm:h-10 mt-2" disabled={busy}>{busy && <Spinner />}Save and continue</Button>
              </form>
            </CardContent>
          </Card>
        )}

        {/* Credentials Card */}
        {!needsPassword && <Card className="border border-hairline shadow-md ring-0 py-0 gap-0 overflow-hidden">
          <CardContent className="p-6 space-y-4">
            <form onSubmit={handleStandardLogin} className="space-y-3.5">
              <Field className="gap-1">
                <FieldLabel htmlFor="login-email" className="text-xs font-medium text-ink-secondary">
                  University Email
                </FieldLabel>
                <Input
                  id="login-email"
                  className="w-full h-11 sm:h-9 px-3 text-base sm:text-sm bg-surface border-outline rounded-lg text-ink placeholder:text-ink-muted hover:border-ink-muted focus-visible:border-navy focus-visible:ring-2 focus-visible:ring-action/25"
                  type="email"
                  placeholder="name@university.edu"
                  aria-invalid={Boolean(error)}
                  aria-describedby={error ? 'login-error' : undefined}
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  autoComplete="email"
                />
              </Field>

              <Field className="gap-1">
                <FieldLabel htmlFor="login-password" className="text-xs font-medium text-ink-secondary">
                  Password
                </FieldLabel>
                <InputGroup className="h-11 sm:h-9 bg-surface border-outline rounded-lg hover:border-ink-muted">
                  <InputGroupInput
                    id="login-password"
                    className="text-base sm:text-sm text-ink placeholder:text-ink-muted"
                    type={showPassword ? 'text' : 'password'}
                    placeholder="Enter your password"
                    aria-invalid={Boolean(error)}
                    aria-describedby={error ? 'login-error' : undefined}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    autoComplete="current-password"
                  />
                  <InputGroupAddon align="inline-end">
                    <Tip label={showPassword ? 'Hide password' : 'Show password'}>
                      <InputGroupButton
                        size="icon-sm"
                        aria-label={showPassword ? 'Hide password' : 'Show password'}
                        onClick={() => setShowPassword((v) => !v)}
                        className="text-ink-muted hover:text-ink"
                      >
                        {showPassword ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
                      </InputGroupButton>
                    </Tip>
                  </InputGroupAddon>
                </InputGroup>
              </Field>

              {error && (
                <Alert id="login-error" variant="destructive" role="alert" className="py-2.5 px-3">
                  <AlertCircle className="size-4 shrink-0" />
                  <AlertDescription className="text-xs leading-relaxed">{error}</AlertDescription>
                </Alert>
              )}

              <Button type="submit" variant="primary" size="lg" className="w-full h-11 sm:h-10 mt-2" disabled={busy}>
                {busy && <Spinner />}
                Sign In
              </Button>
            </form>
          </CardContent>
        </Card>}

      </main>

      {/* Footer */}
      <footer className="max-w-6xl w-full mx-auto mt-auto pt-6 border-t border-hairline flex flex-col sm:flex-row items-center justify-between gap-2 text-xs text-ink-muted">
        <div>RFID tap-in · QR seat claiming · Live seat map</div>
      </footer>
    </div>
  );
};
