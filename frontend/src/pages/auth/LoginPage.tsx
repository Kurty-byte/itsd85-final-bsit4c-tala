import React, { useState } from 'react';
import { useNavigate } from 'react-router';
import { useSmartLabStore } from '../../store/useSmartLabStore';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Field, FieldLabel } from '@/components/ui/field';
import { isDemo } from '../../lib/utils';
import { isActive } from '../../lib/admin';
import type { User } from '../../types/domain';
import {
  Card,
  CardHeader,
  CardTitle,
  CardDescription,
  CardContent,
} from '@/components/ui/card';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { ShieldCheck, UserCheck, Terminal, ArrowRight, Radio, AlertCircle } from 'lucide-react';

export const LoginPage: React.FC = () => {
  const navigate = useNavigate();
  const demo = isDemo();
  const { state, currentUser, setCurrentUser, changePassword } = useSmartLabStore();

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');

  // A freshly created account must set its own password before going anywhere.
  const needsPassword = Boolean(currentUser?.must_change_password);

  const goHome = (role: User['role']) => {
    navigate(role === 'STUDENT' ? '/student' : role === 'INSTRUCTOR' ? '/instructor' : '/custodian');
  };

  const signIn = (user: User) => {
    if (!isActive(user)) {
      setError('This account is disabled. Contact the lab custodian.');
      return;
    }
    setCurrentUser(user);
    if (!user.must_change_password) goHome(user.role);
  };

  const handleSetPassword = (e: React.FormEvent) => {
    e.preventDefault();
    if (newPassword !== confirmPassword) {
      setError('The two passwords do not match.');
      return;
    }
    const result = changePassword(newPassword);
    if (!result.ok) {
      setError(result.error);
      return;
    }
    if (currentUser) goHome(currentUser.role);
  };

  const handleStandardLogin = (e: React.FormEvent) => {
    e.preventDefault();
    if (!email || !password) {
      setError('Please provide your university email and password.');
      return;
    }

    const matchedUser = state.users.find(
      (u) => u.email.toLowerCase() === email.trim().toLowerCase(),
    );

    if (matchedUser) {
      signIn(matchedUser);
    } else {
      setError(demo ? 'Invalid credentials. Use one of the Demo Persona shortcuts below.' : 'Email or password is incorrect.');
    }
  };

  const handleDemoLogin = (userId: string) => {
    const user = state.users.find((u) => u.id === userId);
    if (!user) return;
    signIn(user);
  };

  return (
    <div className="min-h-screen bg-canvas flex flex-col p-4 sm:p-6 lg:p-8 font-sans">
      {/* Top Bar */}
      <header className="max-w-6xl w-full mx-auto flex items-center justify-between pb-6 border-b border-hairline">
        <div className="flex items-center gap-2.5">
          <img src="/logo.png" alt="SmartLab logo" className="size-8 rounded-lg object-contain shadow-xs" />

          <div>
            <h1 className="font-display font-bold text-lg text-ink tracking-tight">SmartLab</h1>
            <p className="text-xs text-ink-muted -mt-0.5">Laboratory Access & Accountability</p>
          </div>
        </div>

        {demo && <a
          href="/simulator"
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex items-center gap-1.5 text-xs font-mono font-medium text-action hover:text-action-hover bg-status-blue-bg/80 border border-status-blue-dot/30 px-3 py-1.5 rounded-lg transition-colors shadow-xs"
        >
          <Terminal className="size-3.5" />
          <span>Launch /simulator tab</span>
          <ArrowRight className="size-3" />
        </a>}
      </header>

      {/* Main Login Frame */}
      <main className="max-w-md w-full mx-auto my-8 sm:my-auto space-y-6">
        <div className="text-center space-y-1.5">
          <h2 className="font-display font-bold text-2xl sm:text-3xl text-ink tracking-tight">
            Laboratory Portal
          </h2>
          <p className="text-xs text-ink-secondary">
            Sign in to access your attendance, workstation claiming, or laboratory console.
          </p>
        </div>

        {needsPassword && (
          <Card className="border border-hairline shadow-md ring-0 py-0 gap-0 overflow-hidden">
            <CardHeader className="p-6 pb-2 text-center">
              <CardTitle className="text-base text-ink font-display font-semibold">Set a new password</CardTitle>
              <CardDescription className="text-xs text-ink-muted">
                Your account was created with a temporary password. Choose your own to continue.
              </CardDescription>
            </CardHeader>
            <CardContent className="p-6 pt-2">
              <form onSubmit={handleSetPassword} className="space-y-3.5">
                <Field className="gap-1">
                  <FieldLabel htmlFor="new-password" className="text-xs font-medium text-ink-secondary">New password</FieldLabel>
                  <Input
                    id="new-password"
                    type="password"
                    autoComplete="new-password"
                    value={newPassword}
                    onChange={(e) => setNewPassword(e.target.value)}
                    className="w-full h-8 px-2.5 text-xs bg-surface border-outline rounded-lg text-ink"
                  />
                </Field>
                <Field className="gap-1">
                  <FieldLabel htmlFor="confirm-password" className="text-xs font-medium text-ink-secondary">Confirm password</FieldLabel>
                  <Input
                    id="confirm-password"
                    type="password"
                    autoComplete="new-password"
                    value={confirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                    className="w-full h-8 px-2.5 text-xs bg-surface border-outline rounded-lg text-ink"
                  />
                </Field>
                {error && (
                  <Alert variant="destructive" className="py-2.5 px-3">
                    <AlertCircle className="size-4 shrink-0" />
                    <AlertDescription className="text-xs leading-relaxed">{error}</AlertDescription>
                  </Alert>
                )}
                <Button type="submit" variant="primary" size="lg" className="w-full mt-2">Save and continue</Button>
              </form>
            </CardContent>
          </Card>
        )}

        {/* Credentials Card */}
        {!needsPassword && <Card className="border border-hairline shadow-md ring-0 py-0 gap-0 overflow-hidden">
          <CardHeader className="p-6 pb-2 text-center">
            <CardTitle className="text-base text-ink font-display font-semibold">User Credentials</CardTitle>
            <CardDescription className="text-xs text-ink-muted">Sign in with your university account</CardDescription>
          </CardHeader>
          <CardContent className="p-6 pt-2 space-y-4">
            <form onSubmit={handleStandardLogin} className="space-y-3.5">
<Field className="gap-1">
                <FieldLabel htmlFor="login-email" className="text-xs font-medium text-ink-secondary">
                  University Email
                </FieldLabel>
                <Input
                  id="login-email"
                  className="w-full h-8 px-2.5 text-xs bg-surface border-outline rounded-lg text-ink placeholder:text-ink-muted hover:border-ink-muted focus-visible:border-navy focus-visible:ring-2 focus-visible:ring-action/25"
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
                <Input
                  id="login-password"
                  className="w-full h-8 px-2.5 text-xs bg-surface border-outline rounded-lg text-ink placeholder:text-ink-muted hover:border-ink-muted focus-visible:border-navy focus-visible:ring-2 focus-visible:ring-action/25"
                  type="password"
                  placeholder="Enter your password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  autoComplete="current-password"
                />
              </Field>

              {error && (
                <Alert variant="destructive" className="py-2.5 px-3">
                  <AlertCircle className="size-4 shrink-0" />
                  <AlertDescription className="text-xs leading-relaxed">{error}</AlertDescription>
                </Alert>
              )}

              <Button type="submit" variant="primary" size="lg" className="w-full mt-2">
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

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
            {/* Student */}
            <button
              type="button"
              onClick={() => handleDemoLogin('usr-student-1')}
              className="p-3 text-left bg-surface hover:bg-surface-low border border-outline hover:border-action rounded-xl transition-all duration-150 cursor-pointer shadow-xs group"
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
                {state.users.find((u) => u.id === 'usr-student-1')?.full_name || 'Student'}
              </div>
              <div className="text-xs font-mono text-ink-muted">
                ID: {state.users.find((u) => u.id === 'usr-student-1')?.student_id || '202600001'}
              </div>
            </button>

            {/* Instructor */}
            <button
              type="button"
              onClick={() => handleDemoLogin('usr-instructor-1')}
              className="p-3 text-left bg-surface hover:bg-surface-low border border-outline hover:border-action rounded-xl transition-all duration-150 cursor-pointer shadow-xs group"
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
              <div className="font-semibold text-xs text-ink truncate">Ken Tabianan</div>
              <div className="text-xs font-mono text-ink-muted">CISC - Lab25</div>
            </button>

            {/* Custodian */}
            <button
              type="button"
              onClick={() => handleDemoLogin('usr-custodian-1')}
              className="p-3 text-left bg-surface hover:bg-surface-low border border-outline hover:border-action rounded-xl transition-all duration-150 cursor-pointer shadow-xs group"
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
              <div className="font-semibold text-xs text-ink truncate">Yuri Salise</div>
              <div className="text-xs font-mono text-ink-muted">Laboratory Custodian</div>
            </button>
          </div>
        </div>}
      </main>

      {/* Footer */}
      <footer className="max-w-6xl w-full mx-auto mt-auto pt-6 border-t border-hairline flex flex-col sm:flex-row items-center justify-between gap-2 text-xs text-ink-muted">
        <div>SmartLab Autonomous Laboratory Ingestion & Anomaly Detection</div>
      </footer>
    </div>
  );
};
