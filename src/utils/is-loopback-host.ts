/** True for localhost, 127.0.0.1, ::1 and *.localhost hosts or URLs. */
export function isLoopbackHost(host: string): boolean {
  const trimmed = host.trim();
  if (!trimmed) return false;
  let hostname = trimmed;
  try {
    hostname = new URL(
      /^[a-z][a-z\d+.-]*:\/\//i.test(trimmed) ? trimmed : `http://${trimmed}`,
    ).hostname;
  } catch {
    // Not a URL: compare the raw value.
  }
  const name = hostname.toLowerCase().replace(/^\[|\]$/g, "");
  return (
    name === "localhost" ||
    name.endsWith(".localhost") ||
    name === "::1" ||
    /^127(?:\.\d{1,3}){3}$/.test(name)
  );
}
