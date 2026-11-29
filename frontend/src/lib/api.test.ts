import { describe, expect, it } from 'vitest';
import { ApiError, errorMessage, fieldErrorMap } from './api';

describe('API error helpers', () => {
  it('extracts per-field validation errors from error.details[]', () => {
    const err = new ApiError(400, 'VALIDATION_ERROR', 'body/email must match format "email"', {
      details: [
        { field: 'email', message: 'must match format "email"' },
        { field: 'password', message: 'must have required property \'password\'' },
      ],
    });
    expect(fieldErrorMap(err)).toEqual({
      email: 'must match format "email"',
      password: "must have required property 'password'",
    });
    expect(errorMessage(err)).toContain('email: must match format "email"');
  });

  it('formats OUT_OF_GEOFENCE with rounded distance', () => {
    const err = new ApiError(422, 'OUT_OF_GEOFENCE', 'too far', { distance_m: 84.6 });
    expect(errorMessage(err)).toBe('You are 85 m from the lab, outside the allowed area.');
    expect(fieldErrorMap(err)).toEqual({});
  });
});
