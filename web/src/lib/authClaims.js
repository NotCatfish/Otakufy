export function decodeJwtClaims(token) {
  try {
    const parts = String(token || '').split('.');
    if (parts.length !== 3 || !parts[1]) return null;
    const b64 = parts[1].replace(/-/g, '+').replace(/_/g, '/');
    const json = Buffer.from(b64, 'base64').toString('utf8');
    return JSON.parse(json);
  } catch {
    return null;
  }
}

export function getLatestAuthTimestamp(claims) {
  if (!claims || typeof claims !== 'object') return 0;
  let latestInteractive = 0;
  if (Array.isArray(claims.amr)) {
    for (const entry of claims.amr) {
      const method = String(entry?.method || '').toLowerCase();
      if (method === 'refresh') continue;
      const ts = Number(entry?.timestamp || 0);
      if (ts > latestInteractive) latestInteractive = ts;
    }
  }
  if (latestInteractive > 0) return latestInteractive;
  return Number(claims.iat || 0);
}
