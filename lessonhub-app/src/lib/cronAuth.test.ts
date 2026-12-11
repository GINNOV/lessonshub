import { NextRequest } from 'next/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { isAuthorizedCronRequest } from './cronAuth';

describe('cron authorization', () => {
  afterEach(() => vi.unstubAllEnvs());

  it('requires a configured secret and matching bearer header', () => {
    const endpoint = 'https://example.invalid/api/cron/daily';
    const headers = { Authorization: 'Bearer fixture-secret' };

    vi.stubEnv('CRON_SECRET', undefined);
    expect(isAuthorizedCronRequest(new NextRequest(endpoint, { headers }))).toBe(false);

    vi.stubEnv('CRON_SECRET', 'fixture-secret');
    expect(isAuthorizedCronRequest(new NextRequest(endpoint, { headers }))).toBe(true);
    expect(isAuthorizedCronRequest(new NextRequest(endpoint))).toBe(false);
  });
});
