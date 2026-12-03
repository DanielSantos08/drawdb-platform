import { nanoid } from "nanoid";

const STORAGE_KEY = "drawdb_platform_identity_v1";

const COLLAB_PALETTE = [
  "#2563eb",
  "#0d9488",
  "#d97706",
  "#e11d48",
  "#7c3aed",
  "#059669",
  "#db2777",
  "#ea580c",
];

function pickColor(seed) {
  let hash = 0;
  for (let i = 0; i < seed.length; i += 1) {
    hash = (hash * 31 + seed.charCodeAt(i)) | 0;
  }
  return COLLAB_PALETTE[Math.abs(hash) % COLLAB_PALETTE.length];
}

export function loadClientIdentity() {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed?.clientId && parsed?.name && parsed?.color) {
        return parsed;
      }
    }
  } catch {
    // Fallback to fresh identity if storage is unavailable
  }

  const clientId = nanoid(12);
  const suffix = clientId.slice(0, 4).toUpperCase();
  const identity = {
    clientId,
    name: `Architect ${suffix}`,
    color: pickColor(clientId),
  };

  saveClientIdentity(identity);
  return identity;
}

export function saveClientIdentity(identity) {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(identity));
  } catch {
    // Ignore storage quota errors
  }
}

export { COLLAB_PALETTE };
