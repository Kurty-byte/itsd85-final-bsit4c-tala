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
import { isDemo } from '../../lib/utils';
import {
  Card,
  CardHeader,
  CardTitle,
  CardDescription,
  CardContent,
} from '@/components/ui/card';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Spinner } from '@/components/ui/spinner';
import { ShieldCheck, UserCheck, UserCog, Radio, AlertCircle, Eye, EyeOff } from 'lucide-react';

const HOME: Record<Role, string> = { STUDENT: '/student', INSTRUCTOR: '/instructor', CUSTODIAN: '/custodian', ADMIN: '/admin' };

const DEMO_PASSWORD = 'tala1234';
const DEMO_EMAIL: Record<Role, string> = {
  STUDENT: 'student1@tala.test',
  INSTRUCTOR: 'instructor@tala.test',
  CUSTODIAN: 'custodian@tala.test',
  ADMIN: 'admin@tala.test',
};

export const LoginPage: React.FC = () => {
  const demo = isDemo();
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

  const handleDemoLogin = (role: Role) => {
    setEmail(DEMO_EMAIL[role]);
    setPassword(DEMO_PASSWORD);
    void run(() => login(DEMO_EMAIL[role], DEMO_PASSWORD));
  };

  if (user && !needsPassword) return <Navigate to={HOME[user.role]} replace />;

  return (
    <div className="min-h-dvh bg-canvas flex flex-col p-4 sm:p-6 lg:p-8 font-sans">
      {/* Top Bar */}
      <header className="max-w-6xl w-full mx-auto flex items-center justify-between pb-6 border-b border-hairline">
        <div className="flex items-center gap-2.5">
          <img src="/logo.png" alt="Tala logo" className="size-8 rounded-lg object-contain shadow-xs" />

          <div>
            <h1 className="font-display font-bold text-lg text-ink tracking-tight">Tala</h1>
            <p className="text-xs text-ink-muted -mt-0.5">Laboratory Access & Accountability</p>
          </div>
        </div>

      </header>

      {/* Main Login Frame */}
      <main className="max-w-md w-full mx-auto my-8 sm:my-auto space-y-6">
        <div className="text-center space-y-1.5">
          <h2 className="font-display font-bold text-2xl sm:text-3xl text-ink tracking-tight">
            Laboratory Portal
          </h2>
          <p className="text-[13px] text-ink-secondary">
            Sign in to access your attendance, workstation claiming, or laboratory console.
          </p>
        </div>

        {needsPassword && (
          <Card className="border border-hairline shadow-md ring-0 py-0 gap-0 overflow-hidden">
            <CardHeader className="p-6 pb-2 text-center">
              <CardTitle className="text-base text-ink font-display font-semibold">Set a new password</CardTitle>
              <CardDescription className="text-[13px] text-ink-muted">
                Your account was created with a temporary password. Choose your own to continue.
              </CardDescription>
            </CardHeader>
            <CardContent className="p-6 pt-2">
              <form onSubmit={handleSetPassword} className="space-y-3.5">
                <Field className="gap-1">
                  <FieldLabel htmlFor="current-password" className="text-xs font-medium text-ink-secondary">Current (temporary) password</FieldLabel>
                  <InputGroup className="h-11 sm:h-9 bg-surface border-outline rounded-lg">
                    <InputGroupInput
                      id="current-password"
                      type={showNewPasswords ? 'text' : 'password'}
                      autoComplete="current-password"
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
                    value={confirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                    className="w-full h-11 sm:h-9 px-3 text-base sm:text-sm bg-surface border-outline rounded-lg text-ink"
                  />
                </Field>
                {error && (
                  <Alert variant="destructive" className="py-2.5 px-3">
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
          <CardHeader className="p-6 pb-2 text-center">
            <CardTitle className="text-base text-ink font-display font-semibold">User Credentials</CardTitle>
            <CardDescription className="text-[13px] text-ink-muted">Sign in with your university account</CardDescription>
          </CardHeader>
          <CardContent className="p-6 pt-2 space-y-4">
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
                <Alert variant="destructive" className="py-2.5 px-3">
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

        {/* Quick Demo Personas Selector */}
        {demo && !needsPassword && <div className="space-y-3">
          <div className="flex items-center justify-between text-xs text-ink-muted">
            <span className="font-medium uppercase tracking-wider text-xs">
              Demo Quick-Switch Personas
            </span>
            <span className="font-mono text-xs text-action">1-Click Sign-in</span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            {/* Student */}
            <button
              type="button"
              disabled={busy}
              onClick={() => handleDemoLogin('STUDENT')}
              className="p-3 text-left bg-surface hover:bg-surface-low border border-outline hover:border-action rounded-xl transition-all duration-150 cursor-pointer shadow-xs group disabled:opacity-60 disabled:pointer-events-none"
            >
              <div className="flex items-center justify-between mb-1.5">
                <Badge
                  variant="outline"
                  className="text-xs font-mono font-medium px-1.5 py-0 h-4 bg-status-blue-bg text-status-blue-text border-status-blue-dot/30"
                >
                  STUDENT
                </Badge>
                <Radio className="size-3.5 text-ink-muted group-hover:text-action transition-colors" />
              </div>
              <div className="font-semibold text-xs text-ink truncate">
                Velasco, Kurt
              </div>
              <div className="text-xs font-mono text-ink-muted">
                ID: 2024-0001
              </div>
            </button>

            {/* Instructor */}
            <button
              type="button"
              disabled={busy}
              onClick={() => handleDemoLogin('INSTRUCTOR')}
              className="p-3 text-left bg-surface hover:bg-surface-low border border-outline hover:border-action rounded-xl transition-all duration-150 cursor-pointer shadow-xs group disabled:opacity-60 disabled:pointer-events-none"
            >
              <div className="flex items-center justify-between mb-1.5">
                <Badge
                  variant="outline"
                  className="text-xs font-mono font-medium px-1.5 py-0 h-4 bg-status-amber-bg text-status-amber-text border-status-amber-dot/30"
                >
                  INSTRUCTOR
                </Badge>
                <UserCheck className="size-3.5 text-ink-muted group-hover:text-action transition-colors" />
              </div>
              <div className="font-semibold text-xs text-ink truncate">Gil, Prof.</div>
              <div className="text-xs font-mono text-ink-muted">CISC - Lab25</div>
            </button>

            {/* Custodian */}
            <button
              type="button"
              disabled={busy}
              onClick={() => handleDemoLogin('CUSTODIAN')}
              className="p-3 text-left bg-surface hover:bg-surface-low border border-outline hover:border-action rounded-xl transition-all duration-150 cursor-pointer shadow-xs group disabled:opacity-60 disabled:pointer-events-none"
            >
              <div className="flex items-center justify-between mb-1.5">
                <Badge
                  variant="outline"
                  className="text-xs font-mono font-medium px-1.5 py-0 h-4 bg-status-teal-bg text-status-teal-text border-status-teal-dot/30"
                >
                  CUSTODIAN
                </Badge>
                <ShieldCheck className="size-3.5 text-ink-muted group-hover:text-action transition-colors" />
              </div>
              <div className="font-semibold text-xs text-ink truncate">Lab Custodian</div>
              <div className="text-xs font-mono text-ink-muted">Laboratory Custodian</div>
            </button>

            {/* Admin */}
            <button
              type="button"
              disabled={busy}
              onClick={() => handleDemoLogin('ADMIN')}
              className="p-3 text-left bg-surface hover:bg-surface-low border border-outline hover:border-action rounded-xl transition-all duration-150 cursor-pointer shadow-xs group disabled:opacity-60 disabled:pointer-events-none"
            >
              <div className="flex items-center justify-between mb-1.5">
                <Badge
                  variant="outline"
                  className="text-xs font-mono font-medium px-1.5 py-0 h-4 bg-navy-tint text-navy border-navy/25"
                >
                  ADMIN
                </Badge>
                <UserCog className="size-3.5 text-ink-muted group-hover:text-action transition-colors" />
              </div>
              <div className="font-semibold text-xs text-ink truncate">System Admin</div>
              <div className="text-xs font-mono text-ink-muted">System Administrator</div>
            </button>
          </div>
        </div>}
      </main>

      {/* Footer */}
      <footer className="max-w-6xl w-full mx-auto mt-auto pt-6 border-t border-hairline flex flex-col sm:flex-row items-center justify-between gap-2 text-xs text-ink-muted">
        <div>Tala Autonomous Laboratory Ingestion & Anomaly Detection</div>
      </footer>
    </div>
  );
};
