/**
 * Only paths inside this app may be a post-login destination.
 *
 * The platform controls several values in a launch (target link, custom
 * parameters). If any of them could become the redirect target, a crafted launch
 * could bounce a freshly signed-in person to another site: an open redirect that
 * is especially valuable to phishers because it happens right after a real login.
 * So the destination is always built here, from ids this app resolved itself,
 * and checked once more by this function before use.
 *
 * Browsers treat "/\evil.example" and "//evil.example" as protocol-relative URLs
 * to another host, so a leading single slash alone is not enough.
 */
export function isInternalPath(path: string): boolean {
  if (path.length === 0 || path.length > 500) return false;
  if (!path.startsWith("/")) return false;
  if (path.startsWith("//")) return false;
  // backslashes, control characters, and whitespace: parsers disagree about them
  if (/[\\\u0000-\u001f\u007f\s]/.test(path)) return false;
  return true;
}
