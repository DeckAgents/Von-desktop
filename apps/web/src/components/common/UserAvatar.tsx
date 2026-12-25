import { useId, useState, useSyncExternalStore } from "react";

import { cn } from "../../lib/utils";

const USER_AVATAR_STORAGE_PREFIX = "von:user-avatar:v1";
const USER_AVATAR_CHANGE_EVENT = "von:user-avatar-change";
const MAX_AVATAR_DIMENSION = 256;

export type StoredUserAvatar =
  | { readonly kind: "image"; readonly dataUrl: string }
  | { readonly kind: "random"; readonly seed: string };

interface AvatarPalette {
  readonly base: string;
  readonly primary: string;
  readonly secondary: string;
  readonly accent: string;
}

const AVATAR_PALETTES: readonly AvatarPalette[] = [
  { base: "#101828", primary: "#2563eb", secondary: "#38bdf8", accent: "#a5b4fc" },
  { base: "#1e1624", primary: "#9333ea", secondary: "#f472b6", accent: "#fcd34d" },
  { base: "#0f241c", primary: "#059669", secondary: "#34d399", accent: "#fef08a" },
  { base: "#271412", primary: "#ea580c", secondary: "#fb923c", accent: "#fde68a" },
  { base: "#122129", primary: "#0284c7", secondary: "#2dd4bf", accent: "#bae6fd" },
  { base: "#26121d", primary: "#db2777", secondary: "#fb7185", accent: "#f5d0fe" },
  { base: "#1a1f16", primary: "#4d7c0f", secondary: "#84cc16", accent: "#d9f99d" },
  { base: "#1b1829", primary: "#4f46e5", secondary: "#818cf8", accent: "#c4b5fd" },
  { base: "#261c14", primary: "#d97706", secondary: "#fbbf24", accent: "#fed7aa" },
  { base: "#102124", primary: "#0d9488", secondary: "#5eead4", accent: "#cffafe" },
  { base: "#231418", primary: "#e11d48", secondary: "#f97316", accent: "#fecdd3" },
  { base: "#191c22", primary: "#475569", secondary: "#94a3b8", accent: "#e2e8f0" },
  { base: "#141e30", primary: "#1d4ed8", secondary: "#60a5fa", accent: "#fde047" },
  { base: "#2c1320", primary: "#be185d", secondary: "#c084fc", accent: "#fbcfe8" },
  { base: "#0d1f22", primary: "#0e7490", secondary: "#22d3ee", accent: "#a7f3d0" },
  { base: "#261a10", primary: "#c2410c", secondary: "#f59e0b", accent: "#fef3c7" },
  { base: "#191326", primary: "#7c3aed", secondary: "#38bdf8", accent: "#f9a8d4" },
  { base: "#132419", primary: "#15803d", secondary: "#4ade80", accent: "#bbf7d0" },
  { base: "#261522", primary: "#a21caf", secondary: "#e879f9", accent: "#bae6fd" },
  { base: "#1c1f2b", primary: "#3730a3", secondary: "#6366f1", accent: "#fb7185" },
  { base: "#241914", primary: "#9a3412", secondary: "#fb7185", accent: "#fde68a" },
  { base: "#101f1f", primary: "#115e59", secondary: "#2dd4bf", accent: "#99f6e4" },
  { base: "#1d1a14", primary: "#a16207", secondary: "#eab308", accent: "#fef08a" },
  { base: "#1f1526", primary: "#6d28d9", secondary: "#fb923c", accent: "#fde047" },
] as const;

const AVATAR_LAYOUT_COUNT = 10;

function storageKey(userId: string | null | undefined): string {
  return `${USER_AVATAR_STORAGE_PREFIX}:${userId?.trim() || "default"}`;
}

function hashSeed(input: string): number {
  let hash = 2166136261;
  for (let i = 0; i < input.length; i += 1) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

function createSeededRandom(seed: number): () => number {
  let state = seed || 1;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function readRawStoredAvatar(userId: string | null | undefined): string | null {
  if (typeof window === "undefined") return null;
  try {
    return window.localStorage.getItem(storageKey(userId));
  } catch {
    return null;
  }
}

function parseStoredAvatar(raw: string | null): StoredUserAvatar | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<StoredUserAvatar>;
    if (
      parsed.kind === "image" &&
      typeof parsed.dataUrl === "string" &&
      parsed.dataUrl.startsWith("data:image/")
    ) {
      return { kind: "image", dataUrl: parsed.dataUrl };
    }
    if (parsed.kind === "random" && typeof parsed.seed === "string" && parsed.seed.length > 0) {
      return { kind: "random", seed: parsed.seed };
    }
    return null;
  } catch {
    return null;
  }
}

function notifyAvatarChange(): void {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new Event(USER_AVATAR_CHANGE_EVENT));
}

function subscribeAvatarChanges(onChange: () => void): () => void {
  if (typeof window === "undefined") return () => {};
  const handleStorage = (event: StorageEvent) => {
    if (!event.key || event.key.startsWith(USER_AVATAR_STORAGE_PREFIX)) {
      onChange();
    }
  };
  window.addEventListener(USER_AVATAR_CHANGE_EVENT, onChange);
  window.addEventListener("storage", handleStorage);
  return () => {
    window.removeEventListener(USER_AVATAR_CHANGE_EVENT, onChange);
    window.removeEventListener("storage", handleStorage);
  };
}

export function saveUserAvatar(userId: string | null | undefined, avatar: StoredUserAvatar): void {
  if (typeof window === "undefined") return;
  window.localStorage.setItem(storageKey(userId), JSON.stringify(avatar));
  notifyAvatarChange();
}

function resolveAvatarVariant(seed: string): {
  readonly paletteIndex: number;
  readonly layout: number;
  readonly numericSeed: number;
} {
  const numericSeed = hashSeed(seed);
  return {
    paletteIndex: numericSeed % AVATAR_PALETTES.length,
    layout: Math.floor(numericSeed / AVATAR_PALETTES.length) % AVATAR_LAYOUT_COUNT,
    numericSeed,
  };
}

export function randomizeUserAvatar(userId: string | null | undefined): string {
  const previous = parseStoredAvatar(readRawStoredAvatar(userId));
  const previousSeed = previous?.kind === "random" ? previous.seed : userId?.trim() || "von-user";
  const previousVariant = resolveAvatarVariant(previousSeed);

  let nextSeed = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
  for (let attempt = 0; attempt < 24; attempt += 1) {
    const candidate = `${Date.now().toString(36)}-${attempt}-${Math.random().toString(36).slice(2, 10)}`;
    const nextVariant = resolveAvatarVariant(candidate);
    if (
      nextVariant.paletteIndex !== previousVariant.paletteIndex &&
      nextVariant.layout !== previousVariant.layout
    ) {
      nextSeed = candidate;
      break;
    }
  }
  try {
    saveUserAvatar(userId, { kind: "random", seed: nextSeed });
  } catch {
    // Ignore quota or storage restriction failures.
  }
  return nextSeed;
}

export function clearUserAvatar(userId: string | null | undefined): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.removeItem(storageKey(userId));
    notifyAvatarChange();
  } catch {
    // Ignore storage restriction failures.
  }
}

export async function processAvatarImageFile(file: File): Promise<string> {
  if (!file.type.startsWith("image/")) {
    throw new Error("Please choose an image file.");
  }
  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const element = new Image();
      element.onload = () => resolve(element);
      element.onerror = () => reject(new Error("Could not load that image."));
      element.src = objectUrl;
    });

    const width = img.naturalWidth;
    const height = img.naturalHeight;
    if (width <= 0 || height <= 0) {
      throw new Error("Could not read image dimensions.");
    }

    const cropSize = Math.min(width, height);
    const sourceX = (width - cropSize) / 2;
    const sourceY = (height - cropSize) / 2;
    const targetSize = Math.min(MAX_AVATAR_DIMENSION, cropSize);

    const canvas = document.createElement("canvas");
    canvas.width = targetSize;
    canvas.height = targetSize;
    const ctx = canvas.getContext("2d");
    if (!ctx) {
      throw new Error("Image processing is unavailable.");
    }
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(img, sourceX, sourceY, cropSize, cropSize, 0, 0, targetSize, targetSize);

    const webp = canvas.toDataURL("image/webp", 0.86);
    if (webp.startsWith("data:image/webp")) {
      return webp;
    }
    return canvas.toDataURL("image/jpeg", 0.86);
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

export function useStoredUserAvatar(userId: string | null | undefined): StoredUserAvatar | null {
  const raw = useSyncExternalStore(
    subscribeAvatarChanges,
    () => readRawStoredAvatar(userId),
    () => null,
  );
  return parseStoredAvatar(raw);
}

function GeneratedAvatarArt({
  seed,
  className,
}: {
  readonly seed: string;
  readonly className?: string;
}) {
  const uid = useId().replaceAll(":", "");
  const { paletteIndex, layout, numericSeed } = resolveAvatarVariant(seed);
  const rand = createSeededRandom(numericSeed);

  const palette = AVATAR_PALETTES[paletteIndex]!;

  const cx1 = 14 + rand() * 36;
  const cy1 = 14 + rand() * 36;
  const r1 = 22 + rand() * 14;

  const cx2 = 12 + rand() * 40;
  const cy2 = 12 + rand() * 40;
  const r2 = 18 + rand() * 16;

  const cx3 = 18 + rand() * 28;
  const cy3 = 18 + rand() * 28;
  const r3 = 12 + rand() * 12;

  const angle = Math.floor(rand() * 360);
  const flip = rand() > 0.5 ? 1 : -1;
  const waveY = 30 + (rand() - 0.5) * 12;
  const waveDip = 18 + rand() * 14;
  const waveRise = 36 + (rand() - 0.5) * 10;
  const node1x = 14 + rand() * 12;
  const node1y = 14 + rand() * 16;
  const node2x = 36 + rand() * 16;
  const node2y = 12 + rand() * 18;
  const node3x = 16 + rand() * 18;
  const node3y = 38 + rand() * 14;
  const node4x = 40 + rand() * 14;
  const node4y = 36 + rand() * 16;
  const bgId = `av-bg-${uid}`;
  const g1Id = `av-g1-${uid}`;
  const g2Id = `av-g2-${uid}`;
  const clipId = `av-clip-${uid}`;

  let artwork: React.ReactNode;
  switch (layout) {
    case 0:
      // Glowing orbs
      artwork = (
        <>
          <circle cx={cx3} cy={cy3} r={r3} fill={palette.accent} fillOpacity="0.34" />
          <circle
            cx={64 - cx3}
            cy={64 - cy3}
            r={r3 * 0.72}
            fill={palette.secondary}
            fillOpacity="0.38"
          />
        </>
      );
      break;
    case 1:
      // Horizon waves + glowing sun
      artwork = (
        <>
          <circle
            cx={cx3}
            cy={14 + rand() * 14}
            r={8 + rand() * 6}
            fill={palette.accent}
            fillOpacity="0.72"
          />
          <path
            d={`M -6 ${waveY} Q 20 ${waveDip}, 42 ${waveRise} T 72 ${waveY + 4} L 72 72 L -6 72 Z`}
            fill={palette.secondary}
            fillOpacity="0.42"
          />
          <path
            d={`M -6 ${waveY + 12} Q 24 ${waveRise + 8}, 48 ${waveY + 8} T 72 ${waveY + 16} L 72 72 L -6 72 Z`}
            fill={palette.primary}
            fillOpacity="0.55"
          />
        </>
      );
      break;
    case 2:
      // Orbital rings + satellite
      artwork = (
        <>
          <circle
            cx="32"
            cy="32"
            r={16 + rand() * 6}
            fill="none"
            stroke={palette.accent}
            strokeOpacity="0.48"
            strokeWidth={3.5 + rand() * 2.5}
          />
          <circle
            cx="32"
            cy="32"
            r={8 + rand() * 4}
            fill="none"
            stroke={palette.secondary}
            strokeOpacity="0.55"
            strokeWidth="2.5"
          />
          <circle cx={cx3} cy={cy3} r={5 + rand() * 4} fill={palette.accent} fillOpacity="0.85" />
        </>
      );
      break;
    case 3:
      // Diagonal aurora ribbons
      artwork = (
        <g transform={`rotate(${flip * (18 + rand() * 28)} 32 32)`}>
          <rect
            x="-12"
            y={18 + rand() * 8}
            width="88"
            height="14"
            rx="7"
            fill={palette.secondary}
            fillOpacity="0.48"
          />
          <rect
            x="-12"
            y={34 + rand() * 8}
            width="88"
            height="9"
            rx="4.5"
            fill={palette.accent}
            fillOpacity="0.55"
          />
        </g>
      );
      break;
    case 4:
      // Split duotone + floating dot
      artwork = (
        <g transform={`rotate(${angle} 32 32)`}>
          <rect x="32" y="-12" width="48" height="88" fill={palette.secondary} fillOpacity="0.38" />
          <circle cx="22" cy="24" r={9 + rand() * 5} fill={palette.accent} fillOpacity="0.72" />
          <circle cx="44" cy="42" r={6 + rand() * 4} fill={palette.primary} fillOpacity="0.65" />
        </g>
      );
      break;
    case 5:
      // Stacked minimalist arches
      artwork = (
        <>
          <circle
            cx="32"
            cy="56"
            r="34"
            fill="none"
            stroke={palette.secondary}
            strokeOpacity="0.46"
            strokeWidth="7"
          />
          <circle
            cx="32"
            cy="56"
            r="22"
            fill="none"
            stroke={palette.accent}
            strokeOpacity="0.62"
            strokeWidth="6"
          />
          <circle cx="32" cy="56" r="10" fill={palette.primary} fillOpacity="0.78" />
        </>
      );
      break;
    case 6:
      // Constellation
      artwork = (
        <>
          <path
            d={`M ${node1x} ${node1y} L ${node2x} ${node2y} L ${node4x} ${node4y} L ${node3x} ${node3y} Z`}
            fill="none"
            stroke={palette.accent}
            strokeOpacity="0.42"
            strokeWidth="1.6"
          />
          <line
            x1={node1x}
            y1={node1y}
            x2={node4x}
            y2={node4y}
            stroke={palette.secondary}
            strokeOpacity="0.35"
            strokeWidth="1.4"
          />
          <circle cx={node1x} cy={node1y} r="4.2" fill={palette.accent} fillOpacity="0.9" />
          <circle cx={node2x} cy={node2y} r="5.5" fill={palette.secondary} fillOpacity="0.85" />
          <circle cx={node3x} cy={node3y} r="4.8" fill={palette.secondary} fillOpacity="0.8" />
          <circle cx={node4x} cy={node4y} r="3.8" fill={palette.accent} fillOpacity="0.88" />
        </>
      );
      break;
    case 7:
      // Diamond prism
      artwork = (
        <>
          <rect
            x="16"
            y="16"
            width="32"
            height="32"
            rx="8"
            transform={`rotate(${45 + flip * Math.floor(rand() * 14)} 32 32)`}
            fill={palette.secondary}
            fillOpacity="0.42"
          />
          <rect
            x="22"
            y="22"
            width="20"
            height="20"
            rx="5"
            transform={`rotate(${45 - flip * Math.floor(rand() * 12)} 32 32)`}
            fill={palette.accent}
            fillOpacity="0.65"
          />
        </>
      );
      break;
    case 8:
      // Crescent eclipse
      artwork = (
        <>
          <circle cx="32" cy="32" r="20" fill={palette.accent} fillOpacity="0.72" />
          <circle
            cx={32 + flip * (7 + rand() * 5)}
            cy={32 - (5 + rand() * 5)}
            r="17"
            fill={palette.base}
            fillOpacity="0.82"
          />
          <circle cx={cx3} cy={cy3} r="3.5" fill={palette.secondary} fillOpacity="0.85" />
        </>
      );
      break;
    default:
      // Bauhaus quarter-circle mosaic
      artwork = (
        <g transform={`rotate(${Math.floor(rand() * 4) * 90} 32 32)`}>
          <path d="M 0 0 L 32 0 A 32 32 0 0 1 0 32 Z" fill={palette.secondary} fillOpacity="0.52" />
          <path d="M 64 64 L 32 64 A 32 32 0 0 1 64 32 Z" fill={palette.accent} fillOpacity="0.6" />
          <circle cx="48" cy="18" r="9" fill={palette.primary} fillOpacity="0.72" />
          <circle cx="18" cy="46" r="7" fill={palette.accent} fillOpacity="0.48" />
        </g>
      );
      break;
  }

  return (
    <svg
      viewBox="0 0 64 64"
      aria-hidden="true"
      className={cn("size-full shrink-0 select-none", className)}
    >
      <defs>
        <clipPath id={clipId}>
          <circle cx="32" cy="32" r="32" />
        </clipPath>
        <linearGradient
          id={bgId}
          x1="0"
          y1="0"
          x2="1"
          y2="1"
          gradientTransform={`rotate(${angle} 0.5 0.5)`}
        >
          <stop offset="0%" stopColor={palette.base} />
          <stop offset="100%" stopColor={palette.primary} />
        </linearGradient>
        <radialGradient id={g1Id} cx="50%" cy="50%" r="50%">
          <stop offset="0%" stopColor={palette.secondary} stopOpacity="0.95" />
          <stop offset="100%" stopColor={palette.secondary} stopOpacity="0" />
        </radialGradient>
        <radialGradient id={g2Id} cx="50%" cy="50%" r="50%">
          <stop offset="0%" stopColor={palette.accent} stopOpacity="0.9" />
          <stop offset="100%" stopColor={palette.accent} stopOpacity="0" />
        </radialGradient>
      </defs>

      <g clipPath={`url(#${clipId})`}>
        <rect width="64" height="64" fill={`url(#${bgId})`} />
        <circle cx={cx1} cy={cy1} r={r1} fill={`url(#${g1Id})`} />
        <circle cx={cx2} cy={cy2} r={r2} fill={`url(#${g2Id})`} />
        {artwork}
      </g>
    </svg>
  );
}

export function UserAvatar({
  userId,
  avatarUrl,
  alt,
  className,
}: {
  readonly userId: string | null | undefined;
  readonly avatarUrl?: string | null | undefined;
  readonly alt: string;
  readonly className?: string;
}) {
  const stored = useStoredUserAvatar(userId);
  const [failedUrl, setFailedUrl] = useState<string | null>(null);

  const customImageSrc = stored?.kind === "image" ? stored.dataUrl : null;
  const remoteImageSrc =
    stored === null && avatarUrl && avatarUrl.trim().length > 0 && failedUrl !== avatarUrl.trim()
      ? avatarUrl.trim()
      : null;
  const imageSrc = customImageSrc ?? remoteImageSrc;
  const fallbackSeed =
    stored?.kind === "random" ? stored.seed : userId?.trim() || alt.trim() || "von-user";

  return (
    <span
      className={cn(
        "relative inline-flex shrink-0 select-none items-center justify-center overflow-hidden rounded-full bg-muted",
        className,
      )}
    >
      {imageSrc ? (
        <img
          src={imageSrc}
          alt={alt}
          draggable={false}
          className="size-full object-cover"
          onError={() => {
            if (remoteImageSrc) {
              setFailedUrl(remoteImageSrc);
            }
          }}
        />
      ) : (
        <GeneratedAvatarArt seed={fallbackSeed} />
      )}
    </span>
  );
}
