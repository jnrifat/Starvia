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

export function canonicalHash(value: string) {
  const trimmed = value.trim().replace(/ /g, "+");
  if (/^[0-9a-f]{64}$/i.test(trimmed)) return trimmed.toLowerCase();
  if (!/^[a-z0-9+/_-]{43}=?$/i.test(trimmed)) return null;
  const bytes = decodeBase64(trimmed);
  return bytes?.length === 32 ? bytesToHex(bytes) : null;
}

function decoded(value: string) {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

export function extractHash(value: string) {
  const trimmed = value.trim();
  if (!/^https?:\/\//i.test(trimmed)) return canonicalHash(trimmed);

  try {
    const url = new URL(trimmed);
    const candidates: string[] = [];
    const queryKeys = ["hash", "transaction_hash", "tx_hash", "msg_hash", "tx"];

    for (const key of queryKeys) {
      const candidate = url.searchParams.get(key);
      if (candidate) candidates.push(candidate);
    }

    candidates.push(...url.pathname.split("/").filter(Boolean).reverse().map(decoded));

    const fragment = url.hash.replace(/^#/, "");
    if (fragment) {
      const fragmentParameters = new URLSearchParams(fragment);
      for (const key of queryKeys) {
        const candidate = fragmentParameters.get(key);
        if (candidate) candidates.push(candidate);
      }
      candidates.push(...fragment.split("/").filter(Boolean).reverse().map(decoded));
    }

    const embeddedHex = decoded(trimmed).match(/(?:^|[^0-9a-f])([0-9a-f]{64})(?:$|[^0-9a-f])/i)?.[1];
    if (embeddedHex) candidates.push(embeddedHex);

    for (const candidate of candidates) {
      const hash = canonicalHash(candidate);
      if (hash) return hash;
    }
    return null;
  } catch {
    return null;
  }
}
