// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TooltipProvider } from '@/components/ui/tooltip';
import { AuthProvider } from '@/lib/auth';
import { LoginPage } from './LoginPage';

function renderLogin() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <TooltipProvider>
        <AuthProvider>
          <MemoryRouter initialEntries={['/login']}>
            <Routes>
              <Route path="/login" element={<LoginPage />} />
              <Route path="/instructor" element={<div>Instructor Portal Home</div>} />
            </Routes>
          </MemoryRouter>
        </AuthProvider>
      </TooltipProvider>
    </QueryClientProvider>,
  );
}

describe('LoginPage workflow', () => {
  const fetchMock = vi.fn();

  beforeEach(() => {
    localStorage.clear();
    fetchMock.mockReset();
    vi.stubGlobal('fetch', fetchMock);
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it('validates empty fields client-side before calling the API', async () => {
    renderLogin();
    fireEvent.click(screen.getByRole('button', { name: /sign in/i }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Please provide your university email and password.');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('displays server 401 error message and marks inputs aria-invalid', async () => {
    fetchMock.mockResolvedValueOnce(
      new Response(JSON.stringify({ error: { code: 'INVALID_CREDENTIALS', message: 'bad credentials' } }), {
        status: 401,
        headers: { 'content-type': 'application/json' },
      }),
    );

    renderLogin();
    fireEvent.change(screen.getByLabelText(/university email/i), { target: { value: 'ana@tala.test' } });
    fireEvent.change(screen.getByLabelText(/^password$/i), { target: { value: 'wrongpass' } });
    fireEvent.click(screen.getByRole('button', { name: /sign in/i }));

    expect(await screen.findByRole('alert')).toHaveTextContent('Email or password is incorrect.');
    expect(screen.getByLabelText(/university email/i)).toHaveAttribute('aria-invalid', 'true');
  });

  it('authenticates and routes the user to their role home page', async () => {
    fetchMock.mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          token: 'jwt-test-token',
          user: {
            id: 'u-1',
            f_name: 'Prof.',
            m_name: null,
            l_name: 'Gil',
            suffix: null,
            full_name: 'Prof. Gil',
            email: 'instructor@tala.test',
            role: 'INSTRUCTOR',
            student_id: null,
            has_rfid: false,
            rfid_blocked_at: null,
            is_active: true,
            must_change_password: false,
            created_at: '2026-11-01T00:00:00Z',
            sections: [],
          },
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      ),
    );

    renderLogin();
    fireEvent.change(screen.getByLabelText(/university email/i), { target: { value: 'instructor@tala.test' } });
    fireEvent.change(screen.getByLabelText(/^password$/i), { target: { value: 'password123' } });
    fireEvent.click(screen.getByRole('button', { name: /sign in/i }));

    expect(await screen.findByText('Instructor Portal Home')).toBeInTheDocument();
    expect(localStorage.getItem('tala_token')).toBe('jwt-test-token');
    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith('/api/v1/auth/login', expect.objectContaining({ method: 'POST' })));
  });
});
