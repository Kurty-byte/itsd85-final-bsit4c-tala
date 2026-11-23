import { expect, test } from 'vitest';
import { qs } from './queries';

test('qs repeats array params and drops empty values', () => {
  expect(qs({ status: ['A', 'B'], q: '', sort: 'name', limit: 10, none: undefined, empty: [] })).toBe('?status=A&status=B&sort=name&limit=10');
  expect(qs()).toBe('');
});
