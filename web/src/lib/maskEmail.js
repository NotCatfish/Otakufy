/**
 * Masks an email address so only a partial prefix and domain are visible.
 * Example: "indraneelsamanta2005@gmail.com" -> "ind****@gmail.com"
 * @param {string} email
 * @returns {string}
 */
export function maskEmail(email) {
  if (!email || typeof email !== 'string' || !email.includes('@')) return '';
  const [local = '', domain = ''] = email.trim().split('@');
  const visibleCount = local.length <= 2 ? 1 : 3;
  return `${local.slice(0, visibleCount)}****@${domain}`;
}
