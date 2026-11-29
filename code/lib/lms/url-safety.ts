import { LtiError } from "./errors";

/**
 * Guards for URLs this server will fetch or redirect to.
 *
 * The platform's JWKS and token URLs are configured by an admin, but the grade
 * (AGS) and roster (NRPS) endpoints arrive inside the launch token. Those come
 * from the platform, so a hostile or compromised platform could name an address
 * on OUR network (a database, a cloud metadata service) and have this server
 * fetch it. By default only https URLs to public hosts are accepted.
 *
 * `allowInsecure` (MOODLE_ALLOW_INSECURE) relaxes that for local development or
 * a Moodle on a private network.
 *
 * Limit, stated plainly: this inspects the URL as written. A public hostname
 * that DNS-resolves to a private address, or rebinds after the check, is not
 * caught. Closing that needs a resolver-level guard.
 */

function parseIPv4(host: string): number[] | null {
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
  if (!m) return null;
  const octets = m.slice(1).map(Number);
  return octets.every((o) => o >= 0 && o <= 255) ? octets : null;
}

/** The IPv4 address inside a mapped or NAT64 IPv6 literal, or null. */
function embeddedIPv4(host: string): string | null {
  const dotted = /^(?:::ffff:|64:ff9b::)(\d+\.\d+\.\d+\.\d+)$/.exec(host);
  if (dotted) return dotted[1];
  const hex = /^(?:::ffff:|64:ff9b::)([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(host);
  if (!hex) return null;
  const hi = parseInt(hex[1], 16);
  const lo = parseInt(hex[2], 16);
  return `${hi >> 8}.${hi & 255}.${lo >> 8}.${lo & 255}`;
}

/** True for loopback, private, link-local, CGNAT and unspecified addresses. */
export function isPrivateHost(rawHost: string): boolean {
  const host = rawHost.toLowerCase().replace(/^\[|\]$/g, "");

  if (host === "localhost" || host.endsWith(".localhost")) return true;
  // internal-only names that are never a public LMS
  if (host.endsWith(".internal") || host.endsWith(".local")) return true;

  const v4 = parseIPv4(host);
  if (v4) {
    const [a, b] = v4;
    return (
      a === 0 || // "this network", includes 0.0.0.0
      a === 10 ||
      a === 127 || // loopback
      (a === 100 && b >= 64 && b <= 127) || // carrier-grade NAT
      (a === 169 && b === 254) || // link-local, incl. cloud metadata 169.254.169.254
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168)
    );
  }

  if (host.includes(":")) {
    // IPv6 literal
    if (host === "::" || host === "::1") return true;
    if (/^f[cd]/.test(host)) return true; // fc00::/7 unique local
    if (/^fe[89ab]/.test(host)) return true; // fe80::/10 link-local
    // IPv4 carried inside an IPv6 literal: ::ffff:a.b.c.d (mapped) and
    // 64:ff9b::a.b.c.d (NAT64). The URL parser normalises the dotted tail to hex
    // (::ffff:a00:1), so both spellings are handled.
    const embedded = embeddedIPv4(host);
    if (embedded) return isPrivateHost(embedded);
  }

  return false;
}

/**
 * Throws LtiError("unsafe_url") unless `raw` is a URL this server may use.
 * Returns the parsed URL so callers do not parse twice.
 */
export function assertSafeUrl(
  raw: string,
  opts: { allowInsecure: boolean; what?: string },
): URL {
  const what = opts.what ?? "URL";
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new LtiError("unsafe_url", `The ${what} is not a valid URL.`);
  }

  if (url.username || url.password) {
    throw new LtiError("unsafe_url", `The ${what} must not contain credentials.`);
  }
  if (url.protocol !== "https:" && !(opts.allowInsecure && url.protocol === "http:")) {
    throw new LtiError(
      "unsafe_url",
      `The ${what} must use https${opts.allowInsecure ? "" : " (set MOODLE_ALLOW_INSECURE=1 for local development)"}.`,
    );
  }
  if (!opts.allowInsecure && isPrivateHost(url.hostname)) {
    throw new LtiError(
      "unsafe_url",
      `The ${what} points at a private or local address, which is refused (set MOODLE_ALLOW_INSECURE=1 only for development or an internal network).`,
    );
  }
  return url;
}
