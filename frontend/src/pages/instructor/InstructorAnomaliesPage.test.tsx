// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TooltipProvider } from '@/components/ui/tooltip';
import { InstructorAnomaliesPage } from './InstructorAnomaliesPage';

const PENDING_SESSION = {
  id: 'sess-1',
  user_id: 'stu-1',
  full_name: 'Ana Reyes',
  student_id: '2024-0001',
  schedule_id: 'sched-1',
  subject_code: 'CS101',
  workstation_id: 'pc-1',
  pc_number: 5,
  time_in: '2026-11-16T00:05:00Z',
  time_out: null,
  status: 'UNVERIFIED_EXIT',
  result: 'PRESENT',
  notes: [],
  review_status: 'PENDING_REVIEW',
  grace_expires_at: null,
};

function renderPage() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <TooltipProvider>
        <InstructorAnomaliesPage />
      </TooltipProvider>
    </QueryClientProvider>,
  );
}

describe('InstructorAnomaliesPage main workflow', () => {
  const fetchMock = vi.fn();

  beforeEach(() => {
    localStorage.setItem('tala_token', 'test-jwt');
    fetchMock.mockReset();
    vi.stubGlobal('fetch', fetchMock);
  });

  afterEach(() => {
    cleanup();
    localStorage.clear();
    vi.unstubAllGlobals();
  });

  it('loads pending unverified exits and submits instructor approval via PATCH', async () => {
    fetchMock.mockImplementation((url: string, init?: RequestInit) => {
      if (init?.method === 'PATCH') {
        return Promise.resolve(
          new Response(JSON.stringify({ ...PENDING_SESSION, review_status: 'APPROVED' }), {
            status: 200,
            headers: { 'content-type': 'application/json' },
          }),
        );
      }
      if (url.includes('/api/v1/attendance-sessions')) {
        return Promise.resolve(
          new Response(JSON.stringify({ items: [PENDING_SESSION], total: 1 }), {
            status: 200,
            headers: { 'content-type': 'application/json' },
          }),
        );
      }
      return Promise.resolve(new Response('{}', { status: 200, headers: { 'content-type': 'application/json' } }));
    });

    renderPage();

    expect(await screen.findByText('Ana Reyes')).toBeInTheDocument();
    expect(screen.getByText(/1 Pending Resolution/i)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /approve/i }));

    await waitFor(() => {
      const patchCall = fetchMock.mock.calls.find((c) => (c[1] as RequestInit | undefined)?.method === 'PATCH');
      expect(patchCall).toBeTruthy();
      expect(patchCall?.[0]).toBe('/api/v1/attendance-sessions/sess-1');
      expect(JSON.parse(String((patchCall?.[1] as RequestInit).body))).toEqual({
        action: 'instructor_review',
        review_status: 'APPROVED',
      });
    });
  });
});
