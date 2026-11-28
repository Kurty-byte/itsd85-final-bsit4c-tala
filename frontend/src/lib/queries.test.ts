import { expect, test } from 'vitest';
import { auditLogsQueryString, qs } from './queries';

test('qs repeats array params and drops empty values', () => {
  expect(qs({ status: ['A', 'B'], q: '', sort: 'name', limit: 10, none: undefined, empty: [] })).toBe('?status=A&status=B&sort=name&limit=10');
  expect(qs()).toBe('');
});

test('auditLogsQueryString repeats action params and drops empty filters', () => {
  expect(
    auditLogsQueryString({ action: ['LAB_CREATED', 'LAB_UPDATED'], actor_id: '', target_type: 'laboratory', limit: 50, offset: 0 }),
  ).toBe('?action=LAB_CREATED&action=LAB_UPDATED&target_type=laboratory&limit=50&offset=0');
  expect(auditLogsQueryString({ action: [] }, { export: 'csv' })).toBe('?export=csv');
});
