import { test, expect } from '@playwright/test';
import { createApiClient, hasConfiguredAuth } from './api-client';

// Set E2E_AUTH_CHECK_PATH to a protected endpoint the configured token can access.
const authCheckPath = process.env.E2E_AUTH_CHECK_PATH?.trim() || '/';

// Seed for the API target: a reachability check plus an optional auth check.
// Replace '/' with a health or version endpoint your API exposes.
test.describe('API environment', () => {
  test('BASE_URL responds without a server error', async ({ request }) => {
    const api = createApiClient(request);
    const response = await api.get('/');
    expect(
      response.status(),
      `BASE_URL ${api.baseURL || '(from Playwright config)'} returned ${response.status()}`,
    ).toBeLessThan(500);
  });

  test('configured credentials are accepted', async ({ request }) => {
    test.skip(
      !hasConfiguredAuth(),
      'no E2E_API_TOKEN, E2E_API_ROLES or E2E_AUTH_API credentials configured',
    );
    const api = createApiClient(request);
    if (api.auth === 'login') await api.login();
    const response = await api.get(authCheckPath);
    expect(
      [401, 403],
      `authenticated request to ${authCheckPath} was rejected with ${response.status()}`,
    ).not.toContain(response.status());
    expect(response.status()).toBeLessThan(500);
  });
});
