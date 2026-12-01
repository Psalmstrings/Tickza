/**
 * Validate that a redirect target is a safe internal relative path (preventing open redirects).
 */
export function getSafeRedirectPath(candidate, fallback = '/home') {
  if (!candidate || typeof candidate !== 'string') {
    return fallback;
  }

  const trimmed = candidate.trim();

  // Must start with single slash, not protocol-relative // or /\ and must not contain control chars or schemes
  if (!trimmed.startsWith('/')) return fallback;
  if (trimmed.startsWith('//') || trimmed.startsWith('/\\')) return fallback;
  if (/[\r\n\t]/.test(trimmed)) return fallback;

  // Prevent auth loops back onto login/register/verify-email
  const pathOnly = trimmed.split('?')[0].split('#')[0].toLowerCase();
  if (pathOnly === '/login' || pathOnly === '/register' || pathOnly === '/verify-email') {
    return fallback;
  }

  try {
    const resolved = new URL(trimmed, 'https://tickza.local');
    if (resolved.origin !== 'https://tickza.local') {
      return fallback;
    }
    return `${resolved.pathname}${resolved.search}${resolved.hash}`;
  } catch {
    return fallback;
  }
}

export function buildRedirectQuery(redirectPath) {
  const safe = getSafeRedirectPath(redirectPath, '');
  return safe ? `?redirect=${encodeURIComponent(safe)}` : '';
}

export function appendRedirectToPath(targetPath, redirectPath) {
  const safe = getSafeRedirectPath(redirectPath, '');
  if (!safe) return targetPath;
  const separator = targetPath.includes('?') ? '&' : '?';
  return `${targetPath}${separator}redirect=${encodeURIComponent(safe)}`;
}
