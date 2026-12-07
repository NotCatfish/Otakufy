import { resolveSupabaseHostname } from './supabaseConfig.js';

const ALLOWED_AVATAR_MIME_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp']);
const ALLOWED_AVATAR_EXTENSIONS = new Set(['jpg', 'jpeg', 'png', 'webp']);
const MAX_AVATAR_BYTES = 2 * 1024 * 1024;
const MAX_AVATAR_DIMENSION = 512;

const SUPABASE_AVATAR_HOST = resolveSupabaseHostname(process.env.NEXT_PUBLIC_SUPABASE_URL);
const SUPABASE_AVATAR_PREFIX = '/storage/v1/object/public/avatars/';
const GOOGLE_AVATAR_HOST_RE = /^lh[3-6]\.googleusercontent\.com$/;
const SAFE_RASTER_EXT_RE = /\.(?:jpe?g|png|webp)$/i;
const SAFE_LOCAL_EXT_RE = /\.(?:jpe?g|png|webp|avif)$/i;

/**
 * Validate an avatar URL for safe <img> rendering (blocks javascript:, data:, svg, and path traversal).
 * @param {string | null | undefined} url
 * @returns {boolean}
 */
export function isSafeAvatarUrl(url) {
  if (!url || typeof url !== 'string') return false;
  const trimmed = url.trim();
  if (!trimmed || trimmed.length > 512) return false;
  if (/[\x00-\x1f\x7f\s<>]/.test(trimmed)) return false;
  if (trimmed.includes('..') || trimmed.toLowerCase().includes('%2e%2e')) return false;

  if (trimmed.startsWith('/') && !trimmed.startsWith('//')) {
    const pathname = trimmed.split(/[?#]/)[0];
    if (pathname.includes('..') || pathname.toLowerCase().includes('.svg')) return false;
    return SAFE_LOCAL_EXT_RE.test(pathname);
  }

  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch {
    return false;
  }

  if (parsed.protocol !== 'https:' || parsed.username || parsed.password) {
    return false;
  }

  const pathname = parsed.pathname || '';
  if (pathname.includes('..') || pathname.toLowerCase().includes('.svg')) {
    return false;
  }

  if (parsed.hostname === SUPABASE_AVATAR_HOST) {
    return (
      pathname.startsWith(SUPABASE_AVATAR_PREFIX) &&
      pathname.length > SUPABASE_AVATAR_PREFIX.length &&
      SAFE_RASTER_EXT_RE.test(pathname)
    );
  }

  if (GOOGLE_AVATAR_HOST_RE.test(parsed.hostname)) {
    return pathname.length > 1;
  }

  return false;
}

/**
 * Inspect leading file bytes to verify a genuine JPEG, PNG, or WEBP raster signature.
 * Blocks renamed SVGs, HTML, and polyglot script headers.
 * @param {Uint8Array | ArrayBuffer} input
 * @returns {'image/jpeg' | 'image/png' | 'image/webp' | null}
 */
export function detectSafeRasterMagicBytes(input) {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
  if (bytes.length < 12) return null;

  // JPEG: FF D8 FF
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return 'image/jpeg';
  }

  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47 &&
    bytes[4] === 0x0d &&
    bytes[5] === 0x0a &&
    bytes[6] === 0x1a &&
    bytes[7] === 0x0a
  ) {
    return 'image/png';
  }

  // WEBP: "RIFF" .... "WEBP"
  if (
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  ) {
    return 'image/webp';
  }

  return null;
}

/**
 * Validate and re-encode an uploaded avatar File into a clean raster Blob (strips metadata/polyglots).
 * @param {File} file
 * @returns {Promise<{ blob: Blob, contentType: string, extension: string }>}
 */
export async function validateAndSanitizeAvatarFile(file) {
  if (!file || file.size === 0) {
    throw new Error('You must select a non-empty image to upload.');
  }
  if (file.size > MAX_AVATAR_BYTES) {
    throw new Error('Security check: File size exceeds 2MB limit. Please compress your image.');
  }
  if (!ALLOWED_AVATAR_MIME_TYPES.has(file.type)) {
    throw new Error(
      'Security check: Invalid image format. Only safe raster images (JPG, PNG, WEBP) are allowed. SVG and scripts are blocked.'
    );
  }

  const ext = String(file.name || '').split('.').pop()?.toLowerCase() || '';
  if (!ALLOWED_AVATAR_EXTENSIONS.has(ext)) {
    throw new Error('Security check: File extension not permitted.');
  }

  const headerBuf = await file.slice(0, 16).arrayBuffer();
  const detectedMime = detectSafeRasterMagicBytes(headerBuf);
  if (!detectedMime) {
    throw new Error(
      'Security check: File signature does not match a valid JPG, PNG, or WEBP image. Disguised files and SVGs are blocked.'
    );
  }

  // Decode and re-encode through Canvas to strip EXIF metadata, embedded comments, and polyglot payloads.
  const bitmap = await createImageBitmap(file);
  try {
    if (!bitmap.width || !bitmap.height) {
      throw new Error('Security check: Image dimensions are invalid.');
    }
    const scale = Math.min(1, MAX_AVATAR_DIMENSION / Math.max(bitmap.width, bitmap.height));
    const width = Math.max(1, Math.round(bitmap.width * scale));
    const height = Math.max(1, Math.round(bitmap.height * scale));

    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new Error('Could not initialize image sanitizer.');
    }
    ctx.drawImage(bitmap, 0, 0, width, height);

    const exportCanvas = (mime, quality) =>
      new Promise((resolve) => canvas.toBlob(resolve, mime, quality));

    let sanitizedBlob = await exportCanvas('image/webp', 0.9);
    let contentType = 'image/webp';
    let extension = 'webp';

    if (!sanitizedBlob) {
      sanitizedBlob = await exportCanvas('image/png');
      contentType = 'image/png';
      extension = 'png';
    }

    if (!sanitizedBlob || sanitizedBlob.size === 0) {
      throw new Error('Security check: Failed to sanitize image.');
    }
    if (sanitizedBlob.size > MAX_AVATAR_BYTES) {
      throw new Error('Security check: Sanitized image exceeds 2MB limit.');
    }

    return { blob: sanitizedBlob, contentType, extension };
  } finally {
    bitmap.close();
  }
}
