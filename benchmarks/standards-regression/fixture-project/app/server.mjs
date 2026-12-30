import { randomUUID } from "node:crypto";
import { createServer } from "node:http";

const port = Number(process.env.PORT || 4173);
const mutation = process.env.APP_MUTATION || "none";

const users = [
  { email: "admin@example.com", password: "admin-pass-123", role: "admin" },
  { email: "alice@example.com", password: "alice-pass-123", role: "member" },
  { email: "bob@example.com", password: "bob-pass-123", role: "member" },
];

const tokens = new Map();
let projects = [];

function sendJson(res, status, body) {
  res.writeHead(status, { "content-type": "application/json" });
  res.end(JSON.stringify(body));
}

function readJson(req) {
  return new Promise((resolve) => {
    let raw = "";
    req.on("data", (chunk) => {
      raw += chunk;
    });
    req.on("end", () => {
      try {
        resolve(raw ? JSON.parse(raw) : {});
      } catch {
        resolve({});
      }
    });
  });
}

function bearerToken(req) {
  const header = req.headers.authorization || "";
  const match = header.match(/^Bearer (.+)$/);
  return match ? match[1] : null;
}

function authenticate(req) {
  const token = bearerToken(req);
  const user = token ? tokens.get(token) : null;
  if (user) return user;
  if (mutation === "auth_missing") {
    return { email: "guest@example.com", role: "admin" };
  }
  return null;
}

function canAccess(user, project) {
  if (mutation === "ownership_leak") return true;
  return user.role === "admin" || project.ownerEmail === user.email;
}

function allowedTransition(from, to) {
  return (
    (from === "draft" && to === "active") ||
    (from === "active" && to === "archived")
  );
}

const server = createServer(async (req, res) => {
  const url = new URL(req.url, `http://127.0.0.1:${port}`);
  const path = url.pathname;

  if (req.method === "GET" && path === "/health") {
    sendJson(res, 200, { ok: true });
    return;
  }

  if (req.method === "POST" && path === "/api/login") {
    const body = await readJson(req);
    const email = String(body.email || "").trim().toLowerCase();
    const password = String(body.password || "");
    const user = users.find((item) => item.email === email);
    if (!user || (user.password !== password && mutation !== "login_accept_invalid")) {
      if (mutation !== "login_accept_invalid") {
        sendJson(res, 401, { error: "Invalid credentials" });
        return;
      }
    }
    const account = user || { email: email || "unknown@example.com", role: "member" };
    const token = randomUUID();
    tokens.set(token, account);
    sendJson(res, 200, { token, user: { email: account.email, role: account.role } });
    return;
  }

  if (req.method === "GET" && path === "/api/projects") {
    const user = authenticate(req);
    if (!user) {
      sendJson(res, 401, { error: "Unauthorized" });
      return;
    }
    const visible =
      user.role === "admin" || mutation === "list_leak"
        ? projects
        : projects.filter((project) => project.ownerEmail === user.email);
    sendJson(res, 200, { projects: visible });
    return;
  }

  if (req.method === "POST" && path === "/api/projects") {
    const user = authenticate(req);
    if (!user) {
      sendJson(res, 401, { error: "Unauthorized" });
      return;
    }
    const body = await readJson(req);
    const name = String(body.name || "").trim();
    if (!name) {
      sendJson(res, 400, { error: "Name is required" });
      return;
    }
    const project = {
      id: randomUUID(),
      name,
      ownerEmail: user.email,
      status: "draft",
    };
    if (mutation !== "create_noop") projects.push(project);
    sendJson(res, 201, { project });
    return;
  }

  const statusMatch = path.match(/^\/api\/projects\/([^/]+)\/status$/);
  if (req.method === "PATCH" && statusMatch) {
    const user = authenticate(req);
    if (!user) {
      sendJson(res, 401, { error: "Unauthorized" });
      return;
    }
    const project = projects.find((item) => item.id === statusMatch[1]);
    if (!project) {
      sendJson(res, 404, { error: "Project not found" });
      return;
    }
    if (!canAccess(user, project)) {
      sendJson(res, 403, { error: "Forbidden" });
      return;
    }
    const body = await readJson(req);
    const nextStatus = String(body.status || "");
    if (!allowedTransition(project.status, nextStatus)) {
      if (mutation !== "illegal_accept") {
        sendJson(res, 409, { error: "Invalid transition" });
        return;
      }
      project.status = nextStatus;
      sendJson(res, 200, { project });
      return;
    }
    if (mutation !== "transition_noop") project.status = nextStatus;
    sendJson(res, 200, { project });
    return;
  }

  const itemMatch = path.match(/^\/api\/projects\/([^/]+)$/);
  if (req.method === "GET" && itemMatch) {
    const user = authenticate(req);
    if (!user) {
      sendJson(res, 401, { error: "Unauthorized" });
      return;
    }
    const project = projects.find((item) => item.id === itemMatch[1]);
    if (!project) {
      sendJson(res, 404, { error: "Project not found" });
      return;
    }
    if (!canAccess(user, project)) {
      sendJson(res, 403, { error: "Forbidden" });
      return;
    }
    sendJson(res, 200, { project });
    return;
  }

  if (req.method === "DELETE" && itemMatch) {
    const user = authenticate(req);
    if (!user) {
      sendJson(res, 401, { error: "Unauthorized" });
      return;
    }
    const project = projects.find((item) => item.id === itemMatch[1]);
    if (!project) {
      sendJson(res, 404, { error: "Project not found" });
      return;
    }
    if (!canAccess(user, project)) {
      sendJson(res, 403, { error: "Forbidden" });
      return;
    }
    if (mutation !== "delete_noop") {
      projects = projects.filter((item) => item.id !== project.id);
    }
    res.writeHead(204);
    res.end();
    return;
  }

  sendJson(res, 404, { error: "Not found" });
});

server.listen(port, "127.0.0.1", () => {
  console.log(`Project API on http://127.0.0.1:${port}`);
});
