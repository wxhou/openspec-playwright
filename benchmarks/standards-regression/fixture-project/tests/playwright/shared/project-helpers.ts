import {
  expect,
  type APIRequestContext,
  type APIResponse,
} from "@playwright/test";

export interface Project {
  id: string;
  name: string;
  ownerEmail: string;
  status: "draft" | "active" | "archived";
}

export function authHeaders(token: string): { Authorization: string } {
  return { Authorization: `Bearer ${token}` };
}

export async function loginViaApi(
  request: APIRequestContext,
  email: string,
  password: string,
): Promise<string> {
  const response = await request.post("/api/login", {
    data: { email, password },
  });
  expect(response.status()).toBe(200);
  return ((await response.json()) as { token: string }).token;
}

export async function createProjectViaApi(
  request: APIRequestContext,
  token: string,
  name: string,
): Promise<Project> {
  const response = await request.post("/api/projects", {
    headers: authHeaders(token),
    data: { name },
  });
  expect(response.status()).toBe(201);
  return ((await response.json()) as { project: Project }).project;
}

export async function listProjectsViaApi(
  request: APIRequestContext,
  token: string,
): Promise<Project[]> {
  const response = await request.get("/api/projects", {
    headers: authHeaders(token),
  });
  expect(response.status()).toBe(200);
  return ((await response.json()) as { projects: Project[] }).projects;
}

export function getProjectApi(
  request: APIRequestContext,
  token: string,
  id: string,
): Promise<APIResponse> {
  return request.get(`/api/projects/${id}`, { headers: authHeaders(token) });
}

export function transitionProjectApi(
  request: APIRequestContext,
  token: string,
  id: string,
  status: string,
): Promise<APIResponse> {
  return request.patch(`/api/projects/${id}/status`, {
    headers: authHeaders(token),
    data: { status },
  });
}

export function deleteProjectApi(
  request: APIRequestContext,
  token: string,
  id: string,
): Promise<APIResponse> {
  return request.delete(`/api/projects/${id}`, { headers: authHeaders(token) });
}
