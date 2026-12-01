// openspec-pw:target=api
import type { APIRequestContext, APIResponse } from '@playwright/test';

/**
 * Thin request wrapper for API-target tests. Tokens live only in process env;
 * this module never writes credentials to disk or logs their values.
 */
export type ApiRequestOptions = NonNullable<
  Parameters<APIRequestContext['fetch']>[1]
>;

export interface ApiCredentials {
  endpoint?: string;
  username?: string;
  password?: string;
}

export interface ApiClient {
  /** Configured BASE_URL (informational; relative paths use Playwright's use.baseURL). */
  readonly baseURL: string;
  get(path: string, options?: ApiRequestOptions): Promise<APIResponse>;
  post(path: string, options?: ApiRequestOptions): Promise<APIResponse>;
  put(path: string, options?: ApiRequestOptions): Promise<APIResponse>;
  patch(path: string, options?: ApiRequestOptions): Promise<APIResponse>;
  delete(path: string, options?: ApiRequestOptions): Promise<APIResponse>;
  /** Log in on this request context; cookies persist for the rest of the test. */
  login(credentials?: ApiCredentials): Promise<APIResponse>;
}

/** True when a token or a complete login-endpoint credential set is present. */
export function hasConfiguredAuth(): boolean {
  const token = process.env.E2E_API_TOKEN?.trim();
  const endpoint = process.env.E2E_AUTH_API?.trim();
  const username = process.env.E2E_USERNAME?.trim();
  const password = process.env.E2E_PASSWORD;
  return Boolean(token || (endpoint && username && password));
}

export function createApiClient(
  request: APIRequestContext,
  options: { baseURL?: string } = {},
): ApiClient {
  const token = process.env.E2E_API_TOKEN?.trim();
  const baseURL = options.baseURL ?? process.env.BASE_URL ?? '';

  const send = (
    method: string,
    path: string,
    requestOptions: ApiRequestOptions = {},
  ): Promise<APIResponse> =>
    request.fetch(path, {
      ...requestOptions,
      method,
      headers: {
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...requestOptions.headers,
      },
    });

  return {
    baseURL,
    get: (path, requestOptions) => send('GET', path, requestOptions),
    post: (path, requestOptions) => send('POST', path, requestOptions),
    put: (path, requestOptions) => send('PUT', path, requestOptions),
    patch: (path, requestOptions) => send('PATCH', path, requestOptions),
    delete: (path, requestOptions) => send('DELETE', path, requestOptions),
    async login(credentials: ApiCredentials = {}) {
      const endpoint = credentials.endpoint ?? process.env.E2E_AUTH_API;
      const username = credentials.username ?? process.env.E2E_USERNAME;
      const password = credentials.password ?? process.env.E2E_PASSWORD;
      if (!endpoint || !username || !password) {
        throw new Error(
          'API login is not configured: set E2E_AUTH_API, E2E_USERNAME and E2E_PASSWORD',
        );
      }
      const response = await request.post(endpoint, { data: { username, password } });
      if (!response.ok()) {
        throw new Error(`API login failed: ${response.status()} ${response.statusText()}`);
      }
      return response;
    },
  };
}
