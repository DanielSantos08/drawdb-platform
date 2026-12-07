import { SchemaValidationError } from "../../domain/errors.js";

const BLOCKED_METADATA_HOSTS = new Set([
  "169.254.169.254",
  "169.254.170.2",
  "100.100.100.200",
  "metadata.google.internal",
  "metadata.goog",
  "fd00:ec2::254",
  "[fd00:ec2::254]",
]);

/**
 * Validates outbound HTTP(S) URLs configured by workspace admins (LLM providers,
 * GitHub Enterprise API) against SSRF targeting cloud instance metadata services
 * or non-HTTP protocols, while preserving local Ollama / loopback integrations.
 */
export function assertSafeOutboundUrl(rawUrl: string, label = "URL"): string {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    throw new SchemaValidationError(`Invalid ${label}: must be a valid URL.`);
  }

  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    throw new SchemaValidationError(
      `Invalid ${label}: only http:// and https:// protocols are permitted.`,
    );
  }

  if (parsed.username || parsed.password) {
    throw new SchemaValidationError(
      `Invalid ${label}: embedded credentials in URL are not allowed.`,
    );
  }

  const host = parsed.hostname.toLowerCase();
  if (
    BLOCKED_METADATA_HOSTS.has(host) ||
    host.startsWith("169.254.") ||
    host === "0.0.0.0" ||
    host === "::" ||
    host === "[::]"
  ) {
    throw new SchemaValidationError(
      `Blocked ${label}: target host "${host}" is restricted for security.`,
    );
  }

  return parsed.toString().replace(/\/+$/, "");
}
