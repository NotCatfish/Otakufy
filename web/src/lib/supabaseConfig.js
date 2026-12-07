/**
 * Resolve the Supabase project hostname from NEXT_PUBLIC_SUPABASE_URL with production fallback.
 * @param {string | undefined} rawUrl
 * @returns {string}
 */
export function resolveSupabaseHostname(rawUrl = process.env.NEXT_PUBLIC_SUPABASE_URL) {
  try {
    const cleaned = String(rawUrl || '').trim();
    if (cleaned) return new URL(cleaned).hostname;
  } catch {
    // Fallback to configured production project hostname
  }
  return 'uuzicvhytitmnccyonno.supabase.co';
}
