/**
 * Doctor checks for the Web + API companion. Kept out of doctor.ts (close to
 * the 1500-line cap): the companion has its own origin matrix, and its
 * checks are informational so the standard workflow's Verify setup step does
 * not fail when the API origin is unset.
 */
import { join } from "path";
import {
  hasApiCompanion,
  hasApiCompanionConfigMarker,
} from "../shared/app-detect.js";
import {
  API_SUITE_BASE_URL_ENV,
  API_SUITE_CONFIG,
  API_SUITE_PORT_DEFAULT,
  API_SUITE_PORT_ENV,
  API_SUITE_SERVER_COMMAND_ENV,
} from "../shared/suite-paths.js";
import { diagnoseProjectShape } from "../shared/project-shape.js";

export interface CompanionDoctorCheck {
  category: string;
  name: string;
  ok: boolean;
  message: string;
}

function trimmed(value: string | undefined): string {
  return (value ?? "").trim();
}

/**
 * Companion rows. Empty when neither marker exists: a plain Web project must
 * not grow API lines. The origin row is always ok:true (informational) and
 * never falls back to the Web BASE_URL / E2E_SERVER_COMMAND / PORT.
 */
export function companionDoctorChecks(
  projectRoot: string,
  env: NodeJS.ProcessEnv = process.env,
): CompanionDoctorCheck[] {
  const client = hasApiCompanion(projectRoot);
  const config = hasApiCompanionConfigMarker(projectRoot);
  if (!client && !config) return [];

  const checks: CompanionDoctorCheck[] = [];
  checks.push({
    category: "API Companion",
    name: "api-suite-client",
    ok: client,
    message: client
      ? `${join("tests", "api", "api-client.ts")} marker found`
      : `${join("tests", "api", "api-client.ts")} is missing — the config marker alone is not a companion (run: openspec-pw add api after restoring the client)`,
  });
  checks.push({
    category: "API Companion",
    name: "api-suite-config",
    ok: config,
    message: config
      ? API_SUITE_CONFIG
      : `${API_SUITE_CONFIG} is missing — run: openspec-pw update (or openspec-pw add api) to backfill it`,
  });

  const baseUrl = trimmed(env[API_SUITE_BASE_URL_ENV]);
  const command = trimmed(env[API_SUITE_SERVER_COMMAND_ENV]);
  const portRaw = trimmed(env[API_SUITE_PORT_ENV]);
  const parsedPort = Number(portRaw || String(API_SUITE_PORT_DEFAULT));
  const port =
    Number.isInteger(parsedPort) && parsedPort > 0 && parsedPort <= 65535
      ? parsedPort
      : API_SUITE_PORT_DEFAULT;

  const origin = baseUrl
    ? `external service (${API_SUITE_BASE_URL_ENV} set)`
    : command
      ? `${API_SUITE_SERVER_COMMAND_ENV}: ${command}`
      : `not set — set ${API_SUITE_BASE_URL_ENV} or ${API_SUITE_SERVER_COMMAND_ENV} when running the API suite`;
  checks.push({
    category: "API Companion",
    name: "api-suite-origin",
    ok: true,
    message: origin,
  });
  checks.push({
    category: "API Companion",
    name: "api-suite-origin-url",
    ok: true,
    message: baseUrl
      ? baseUrl
      : command
        ? `http://localhost:${port} (${API_SUITE_PORT_ENV}, default ${API_SUITE_PORT_DEFAULT})`
        : `not configured (${API_SUITE_PORT_ENV}, default ${API_SUITE_PORT_DEFAULT})`,
  });
  checks.push({
    category: "API Companion",
    name: "api-suite-web-origin-isolation",
    ok: true,
    message:
      "Web BASE_URL / E2E_SERVER_COMMAND / PORT are not used by the API suite",
  });
  return checks;
}

/** A failing row for an impossible scaffold combination; doctor keeps going. */
export function invalidShapeChecks(projectRoot: string): CompanionDoctorCheck[] {
  const report = diagnoseProjectShape(projectRoot);
  if (!report.invalid) return [];
  return [
    {
      category: "Project",
      name: "project-shape",
      ok: false,
      message: report.invalid.message,
    },
  ];
}
