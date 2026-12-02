export function calculateDistanceMeters(
  lat1: number,
  lon1: number,
  lat2: number,
  lon2: number,
): number {
  const R = 6371e3;
  const phi1 = (lat1 * Math.PI) / 180;
  const phi2 = (lat2 * Math.PI) / 180;
  const deltaPhi = ((lat2 - lat1) * Math.PI) / 180;
  const deltaLambda = ((lon2 - lon1) * Math.PI) / 180;
  const a =
    Math.sin(deltaPhi / 2) * Math.sin(deltaPhi / 2) +
    Math.cos(phi1) * Math.cos(phi2) * Math.sin(deltaLambda / 2) * Math.sin(deltaLambda / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return R * c;
}

export function calculateDistanceKm(
  lat1: number,
  lon1: number,
  lat2: number,
  lon2: number,
): number {
  return calculateDistanceMeters(lat1, lon1, lat2, lon2) / 1000;
}

export function buildWebSocketUrl(apiBaseUrl: string, path: string): string {
  const normalizedBase = apiBaseUrl.replace(/\/+$/, "");
  const normalizedPath = path.startsWith("/") ? path : `/${path}`;

  if (normalizedBase.startsWith("https://")) {
    return `wss://${normalizedBase.slice("https://".length)}${normalizedPath}`;
  }
  if (normalizedBase.startsWith("http://")) {
    return `ws://${normalizedBase.slice("http://".length)}${normalizedPath}`;
  }
  if (normalizedBase.startsWith("wss://") || normalizedBase.startsWith("ws://")) {
    return `${normalizedBase}${normalizedPath}`;
  }

  const wsProtocol =
    typeof window !== "undefined" && window.location.protocol === "https:" ? "wss:" : "ws:";
  return `${wsProtocol}//${normalizedBase}${normalizedPath}`;
}

export function generateTrackingId(prefix = "trk"): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    try {
      return `${prefix}-${crypto.randomUUID()}`;
    } catch {
      // Fallback for non-secure contexts
    }
  }
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}
