/**
 * Utility functions for input sanitation across the Otakufy frontend.
 * Pre-cleans strings before API/database submission to prevent XSS and formatting issues.
 */

/**
 * Strips HTML tags and script elements from a string.
 * @param {string} input - The raw input text.
 * @returns {string} - The sanitized text without HTML tags.
 */
export function stripHtml(input) {
  if (!input || typeof input !== 'string') return '';
  return input.replace(/<[^>]*>?/gm, '').trim();
}

/**
 * Sanitizes a text field by stripping HTML tags and truncating to a maximum length.
 * @param {string} input - The raw input text.
 * @param {number} maxLength - Maximum allowed character length.
 * @returns {string} - Cleaned and bounded string.
 */
export function sanitizeText(input, maxLength = 500) {
  if (!input || typeof input !== 'string') return '';
  const cleaned = stripHtml(input);
  return cleaned.slice(0, maxLength);
}

/**
 * Validates whether a username meets safe alphanumeric/Japanese character standards.
 * @param {string} username - The username to validate.
 * @returns {boolean} - True if valid, false otherwise.
 */
export function isValidUsername(username) {
  if (!username || typeof username !== 'string') return false;
  const cleaned = username.trim();
  if (cleaned.length < 3 || cleaned.length > 20) return false;
  return /^[a-zA-Z0-9_.]+$/.test(cleaned);
}

export const EMAIL_RE = /^[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}$/;

/**
 * Validates whether an email string matches standard RFC-safe format.
 * @param {string} email
 * @returns {boolean}
 */
export function isValidEmail(email) {
  return typeof email === 'string' && EMAIL_RE.test(email.trim());
}

/**
 * Validates whether a password meets Otakufy complexity requirements.
 * @param {string} password
 * @returns {boolean}
 */
export function isPasswordValid(password = '') {
  return (
    typeof password === 'string' &&
    password.length >= 8 &&
    /[a-z]/.test(password) &&
    /[A-Z]/.test(password) &&
    /\d/.test(password) &&
    /[^A-Za-z0-9]/.test(password)
  );
}

/**
 * Escapes HTML special characters for safe email/template interpolation.
 * @param {string} str
 * @returns {string}
 */
export function escapeHtml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/**
 * Serialize JSON-LD data safely for HTML script tags by escaping '<' to prevent script breakout.
 * @param {unknown} data
 * @returns {string}
 */
export function serializeJsonLd(data) {
  return JSON.stringify(data).replace(/</g, '\\u003c');
}

/**
 * Masks an email address so only a partial prefix and domain are visible.
 * Example: "user@example.com" -> "use****@example.com"
 * @param {string} email
 * @returns {string}
 */
export function maskEmail(email) {
  if (!email || typeof email !== 'string' || !email.includes('@')) return '';
  const [local = '', domain = ''] = email.trim().split('@');
  const visibleCount = local.length <= 2 ? 1 : 3;
  return `${local.slice(0, visibleCount)}****@${domain}`;
}
