// openspec-pw:target=api
import type { APIRequestContext, APIResponse } from '@playwright/test';

/**
 * Thin request wrapper for API-target tests. Tokens live only in process env;
 * this module never writes credentials to disk or logs their values.
 */
export type ApiRequestOptions = NonNullable<
  Parameters<APIRequestContext['fetch']>[1]
>;

export type ApiAuthMode = 'token' | 'login' | 'none';

export interface ApiCredentials {
  endpoint?: string;
  username?: string;
  password?: string;
}

export interface ApiRoleConfig {
  token?: string;
  username?: string;
  password?: string;
  endpoint?: string;
}

export interface ApiClientOptions {
  baseURL?: string;
  role?: string;
}

export interface ApiClient {
  /** Configured BASE_URL (informational; relative paths use Playwright's use.baseURL). */
  readonly baseURL: string;
  /** Auth selected from E2E_API_ROLES, or from the legacy single-role variables. */
  readonly auth: ApiAuthMode;
  get(path: string, options?: ApiRequestOptions): Promise<APIResponse>;
  post(path: string, options?: ApiRequestOptions): Promise<APIResponse>;
  put(path: string, options?: ApiRequestOptions): Promise<APIResponse>;
  patch(path: string, options?: ApiRequestOptions): Promise<APIResponse>;
  delete(path: string, options?: ApiRequestOptions): Promise<APIResponse>;
  /** Log in on this request context; cookies persist for the rest of the test. */
  login(credentials?: ApiCredentials): Promise<APIResponse>;
}

interface ResolvedAuth {
  mode: ApiAuthMode;
  role?: string;
  token?: string;
  endpoint?: string;
  username?: string;
  password?: string;
}

interface ResolvedLogin {
  endpoint: string;
  username: string;
  password: string;
}

function readRoles(): Map<string, ApiRoleConfig> | null {
  const raw = process.env.E2E_API_ROLES;
  if (!raw?.trim()) return null;

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new Error('E2E_API_ROLES is not valid JSON');
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    throw new Error(
      'E2E_API_ROLES must be a JSON object mapping role names to credentials',
    );
  }

  const roles = new Map<string, ApiRoleConfig>();
  for (const [name, value] of Object.entries(parsed as Record<string, unknown>)) {
    roles.set(name, parseRole(name, value));
  }
  return roles;
}

function readString(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

function parseRole(name: string, value: unknown): ApiRoleConfig {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new Error(`E2E_API_ROLES entry "${name}" must be an object`);
  }

  const entry = value as Record<string, unknown>;
  for (const field of ['token', 'username', 'password', 'endpoint'] as const) {
    if (entry[field] !== undefined && typeof entry[field] !== 'string') {
      throw new Error(
        `E2E_API_ROLES entry "${name}" field "${field}" must be a string`,
      );
    }
  }

  const token = readString(entry.token).trim();
  const username = readString(entry.username).trim();
  const password = readString(entry.password);
  const endpoint = readString(entry.endpoint).trim();

  if (token && (username || password)) {
    throw new Error(
      `E2E_API_ROLES entry "${name}" must use either token or username/password, not both`,
    );
  }
  if (token) return endpoint ? { token, endpoint } : { token };
  if (!username || !password) {
    throw new Error(
      `E2E_API_ROLES entry "${name}" must contain a non-empty token or a complete username/password pair`,
    );
  }
  return endpoint ? { username, password, endpoint } : { username, password };
}

function selectRole(
  role: string | undefined,
): { name: string; config: ApiRoleConfig } | null {
  const roles = readRoles();
  if (role !== undefined) {
    if (!roles) {
      throw new Error(
        `E2E_API_ROLES is not set; cannot use API role "${role}"`,
      );
    }
    const config = roles.get(role);
    if (!config) {
      const available = [...roles.keys()].sort();
      throw new Error(
        available.length > 0
          ? `Unknown API role "${role}"; available roles: ${available.join(', ')}`
          : `Unknown API role "${role}"; no roles are configured`,
      );
    }
    return { name: role, config };
  }

  const defaultRole = roles?.get('default');
  return defaultRole ? { name: 'default', config: defaultRole } : null;
}

function resolveAuth(role: string | undefined): ResolvedAuth {
  const selected = selectRole(role);
  if (selected) {
    const { config } = selected;
    if (config.token) {
      return {
        mode: 'token',
        role: selected.name,
        token: config.token,
        endpoint: config.endpoint,
      };
    }
    const endpoint = config.endpoint ?? process.env.E2E_AUTH_API?.trim();
    return {
      mode: endpoint && config.username && config.password ? 'login' : 'none',
      role: selected.name,
      endpoint,
      username: config.username,
      password: config.password,
    };
  }

  const token = process.env.E2E_API_TOKEN?.trim();
  if (token) return { mode: 'token', token };
  // openspec-pw:companion-ci-auth-guard
  const endpoint = process.env.E2E_AUTH_API?.trim();
  const username = process.env.E2E_USERNAME?.trim();
  const password = process.env.E2E_PASSWORD;
  return {
    mode: endpoint && username && password ? 'login' : 'none',
    endpoint,
    username,
    password,
  };
}

/** True when the default role or the legacy single-role variables provide auth. */
export function hasConfiguredAuth(): boolean {
  return resolveAuth(undefined).mode !== 'none';
}

function resolveLogin(
  auth: ResolvedAuth,
  credentials: ApiCredentials,
): ResolvedLogin {
  if (auth.role !== undefined) {
    let username = auth.username;
    let password = auth.password;
    if (
      credentials.username !== undefined ||
      credentials.password !== undefined
    ) {
      if (!credentials.username?.trim() || !credentials.password) {
        throw new Error(
          `API login for role "${auth.role}" requires both username and password`,
        );
      }
      username = credentials.username;
      password = credentials.password;
    }
    if (!username || !password) {
      throw new Error(
        `API role "${auth.role}" uses token authentication; pass username and password to login() or use the token`,
      );
    }
    const endpoint =
      credentials.endpoint?.trim() ||
      auth.endpoint ||
      process.env.E2E_AUTH_API?.trim();
    if (!endpoint) {
      throw new Error(
        `API login for role "${auth.role}" has no endpoint; set endpoint on the role or E2E_AUTH_API`,
      );
    }
    return { endpoint, username, password };
  }

  // openspec-pw:companion-ci-login-guard
  const endpoint = credentials.endpoint ?? process.env.E2E_AUTH_API;
  const username = credentials.username ?? process.env.E2E_USERNAME;
  const password = credentials.password ?? process.env.E2E_PASSWORD;
  if (!endpoint || !username || !password) {
    throw new Error(
      'API login is not configured: set E2E_AUTH_API, E2E_USERNAME and E2E_PASSWORD',
    );
  }
  return { endpoint, username, password };
}

export function createApiClient(
  request: APIRequestContext,
  options: ApiClientOptions = {},
): ApiClient {
  const auth = resolveAuth(options.role);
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
        ...(auth.token ? { Authorization: `Bearer ${auth.token}` } : {}),
        ...requestOptions.headers,
      },
    });

  return {
    baseURL,
    auth: auth.mode,
    get: (path, requestOptions) => send('GET', path, requestOptions),
    post: (path, requestOptions) => send('POST', path, requestOptions),
    put: (path, requestOptions) => send('PUT', path, requestOptions),
    patch: (path, requestOptions) => send('PATCH', path, requestOptions),
    delete: (path, requestOptions) => send('DELETE', path, requestOptions),
    async login(credentials: ApiCredentials = {}) {
      const resolved = resolveLogin(auth, credentials);
      const response = await request.post(resolved.endpoint, {
        data: { username: resolved.username, password: resolved.password },
      });
      if (!response.ok()) {
        throw new Error(
          `API login failed: ${response.status()} ${response.statusText()}`,
        );
      }
      return response;
    },
  };
}
