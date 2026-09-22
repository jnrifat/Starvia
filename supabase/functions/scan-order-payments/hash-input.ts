export function bytesToHex(bytes: Uint8Array) {
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

export function decodeBase64(value: string) {
  const normalized = value.replace(/-/g, "+").replace(/_/g, "/");
  const padded = normalized.padEnd(Math.ceil(normalized.length / 4) * 4, "=");
  try {
    return Uint8Array.from(atob(padded), (character) => character.charCodeAt(0));
  } catch {
    return null;
  }
}

export function canonicalHash(value: string | null | undefined) {
  if (!value) return null;
  const trimmed = value.trim().replace(/ /g, "+");
  if (/^[0-9a-f]{64}$/i.test(trimmed)) return trimmed.toLowerCase();
  if (!/^[a-z0-9+/_-]{43}=?$/i.test(trimmed)) return null;
  const bytes = decodeBase64(trimmed);
  return bytes?.length === 32 ? bytesToHex(bytes) : null;
}
