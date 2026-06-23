export const MAX_LISTENERS = 16;
export const MAX_MESSAGE_BYTES = 64 * 1024;
export const tokenPattern = /^[a-zA-Z0-9_-]{43}$/;
export const clientPattern = /^(publisher|listener)-[a-zA-Z0-9_-]{12}$/;

export async function secretsEqual(left, right) {
  const digest = async (value) =>
    new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value)));
  const [a, b] = await Promise.all([digest(left), digest(right)]);
  return a.every((byte, index) => byte === b[index]);
}

export function parseClient(url) {
  const role = url.searchParams.get("role");
  const clientId = url.searchParams.get("clientId");
  const mode = url.searchParams.get("mode") || "";
  if (!["publisher", "listener"].includes(role) || !clientPattern.test(clientId || "")) return null;
  if (role === "publisher" && !["opus", "pcm16"].includes(mode)) return null;
  return { role, clientId, mode: role === "publisher" ? mode : null };
}

export function parseSignal(raw) {
  if (typeof raw !== "string" || new TextEncoder().encode(raw).byteLength > MAX_MESSAGE_BYTES) return null;
  let message;
  try {
    message = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!["offer", "answer", "candidate"].includes(message.type) || !clientPattern.test(message.to || "")) return null;
  if (typeof message.payload !== "object" || message.payload === null) return null;
  return message;
}

export function signalAllowed(fromRole, toRole, type) {
  if (type === "offer") return fromRole === "publisher" && toRole === "listener";
  if (type === "answer") return fromRole === "listener" && toRole === "publisher";
  return fromRole !== toRole;
}
