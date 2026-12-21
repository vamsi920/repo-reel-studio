/**
 * AWS Signature Version 4 with WebCrypto, for the few read-only AWS calls the
 * Edge Functions make. Checked against AWS's published test vectors in
 * `__tests__/supabase/functions/aws-sigv4.test.ts`.
 * https://docs.aws.amazon.com/IAM/latest/UserGuide/reference_sigv-create-signed-request.html
 */

export interface AwsRequest {
  method: string;
  url: string;
  /** Headers to send that must be covered by the signature. */
  headers?: Record<string, string>;
  body?: string;
  region: string;
  /** The service's signing name, e.g. `s3`. */
  service: string;
  accessKeyId: string;
  secretAccessKey: string;
  sessionToken?: string;
  now?: Date;
}

const encoder = new TextEncoder();

function hex(bytes: ArrayBuffer): string {
  return [...new Uint8Array(bytes)]
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
}

async function sha256Hex(text: string): Promise<string> {
  return hex(await crypto.subtle.digest("SHA-256", encoder.encode(text)));
}

async function hmac(key: BufferSource, text: string): Promise<ArrayBuffer> {
  const imported = await crypto.subtle.importKey(
    "raw",
    key,
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  return crypto.subtle.sign("HMAC", imported, encoder.encode(text));
}

/** AWS escapes everything but RFC 3986's unreserved characters. */
function awsEncode(text: string): string {
  return encodeURIComponent(text).replace(
    /[!'()*]/g,
    (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`,
  );
}

function canonicalPath(pathname: string, service: string): string {
  return pathname
    .split("/")
    .map((segment) => {
      const once = awsEncode(decodeURIComponent(segment));
      // Every service but S3 signs the path as it arrives, escaped again.
      return service === "s3" ? once : awsEncode(once);
    })
    .join("/");
}

/** By name, then value, compared as the escaped bytes. */
function canonicalQuery(params: URLSearchParams): string {
  return [...params]
    .map(([name, value]) => [awsEncode(name), awsEncode(value)])
    .sort(([a, x], [b, y]) => (a < b ? -1 : a > b ? 1 : x < y ? -1 : x > y ? 1 : 0))
    .map(([name, value]) => `${name}=${value}`)
    .join("&");
}

/** Returns the headers to send: the given ones plus the signature's own. */
export async function signAwsRequest(
  request: AwsRequest,
): Promise<Record<string, string>> {
  const { method, region, service } = request;
  const url = new URL(request.url);
  const timestamp = (request.now ?? new Date())
    .toISOString()
    .replace(/[-:]|\.\d{3}/g, "");
  const date = timestamp.slice(0, 8);
  const bodyHash = await sha256Hex(request.body ?? "");

  const headers: Record<string, string> = {
    ...request.headers,
    "X-Amz-Date": timestamp,
    // S3 refuses a signed request that does not state its body's hash.
    ...(service === "s3" ? { "X-Amz-Content-Sha256": bodyHash } : {}),
    ...(request.sessionToken
      ? { "X-Amz-Security-Token": request.sessionToken }
      : {}),
  };
  // `fetch` sets Host itself, from this same URL.
  const signed = Object.entries({ ...headers, Host: url.host })
    .map(([name, value]) => [
      name.toLowerCase(),
      value.trim().replace(/\s+/g, " "),
    ])
    .sort(([a], [b]) => (a < b ? -1 : 1));
  const signedNames = signed.map(([name]) => name).join(";");

  const canonicalRequest = [
    method,
    canonicalPath(url.pathname, service),
    canonicalQuery(url.searchParams),
    ...signed.map(([name, value]) => `${name}:${value}`),
    "",
    signedNames,
    bodyHash,
  ].join("\n");

  const scope = `${date}/${region}/${service}/aws4_request`;
  let key: BufferSource = encoder.encode(`AWS4${request.secretAccessKey}`);
  for (const part of [date, region, service, "aws4_request"]) {
    key = await hmac(key, part);
  }
  const signature = hex(
    await hmac(
      key,
      ["AWS4-HMAC-SHA256", timestamp, scope, await sha256Hex(canonicalRequest)].join("\n"),
    ),
  );

  return {
    ...headers,
    Authorization: `AWS4-HMAC-SHA256 Credential=${request.accessKeyId}/${scope}, SignedHeaders=${signedNames}, Signature=${signature}`,
  };
}
