// Centralized image URL resolver and fallback helper for Tickza
export const DEFAULT_EVENT_BANNER =
  'https://images.unsplash.com/photo-1540039155733-5bb30b53aa14?w=1200&auto=format&fit=crop&q=80';

const rawApiOrBackend =
  (typeof import.meta !== 'undefined' &&
    (import.meta.env?.VITE_BACKEND_URL || import.meta.env?.VITE_API_URL)) ||
  'http://localhost:5090';

export const BACKEND_BASE = rawApiOrBackend.replace(/\/api\/?$/, '').replace(/\/+$/, '');

const isLocalHostUrl = (urlStr) =>
  /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?(\/|$)/i.test(urlStr);

/**
 * Resolves an event or asset image URL to a reliable absolute URL.
 * Supports Cloudinary URLs, MongoDB /api/upload/media/:id, /uploads/, data/blob URLs,
 * and automatically upgrades mixed-content HTTP or stale localhost upload URLs.
 */
export function getEventImageUrl(imageInput) {
  if (!imageInput) return DEFAULT_EVENT_BANNER;

  let rawUrl = '';
  if (typeof imageInput === 'string') {
    rawUrl = imageInput.trim();
  } else if (typeof imageInput === 'object') {
    rawUrl = (
      imageInput.url ||
      imageInput.secure_url ||
      imageInput.relativeUrl ||
      imageInput.coverImageUrl ||
      ''
    ).toString().trim();
  }

  if (!rawUrl) return DEFAULT_EVENT_BANNER;

  // Preserve inline data URIs and local object URLs during upload previews
  if (rawUrl.startsWith('data:') || rawUrl.startsWith('blob:')) {
    return rawUrl;
  }

  // Upgrade stored HTTP upload/media URLs or stale localhost URLs to current BACKEND_BASE
  if (rawUrl.startsWith('http://') || rawUrl.startsWith('https://')) {
    try {
      const parsed = new URL(rawUrl);
      const isUploadPath =
        parsed.pathname.startsWith('/uploads/') ||
        parsed.pathname.startsWith('/api/upload/media/');

      if (isUploadPath && (isLocalHostUrl(rawUrl) || !isLocalHostUrl(BACKEND_BASE))) {
        return `${BACKEND_BASE}${parsed.pathname}${parsed.search}`;
      }

      if (
        typeof window !== 'undefined' &&
        window.location.protocol === 'https:' &&
        parsed.protocol === 'http:' &&
        !isLocalHostUrl(rawUrl)
      ) {
        return `https://${parsed.host}${parsed.pathname}${parsed.search}${parsed.hash}`;
      }
    } catch {
      // Fallback to returning rawUrl
    }
    return rawUrl;
  }

  // Backend /api/upload/media/ or /uploads/ relative paths
  if (
    rawUrl.startsWith('/uploads/') ||
    rawUrl.startsWith('uploads/') ||
    rawUrl.startsWith('/api/')
  ) {
    const cleanPath = rawUrl.startsWith('/') ? rawUrl : `/${rawUrl}`;
    return `${BACKEND_BASE}${cleanPath}`;
  }

  if (rawUrl.startsWith('/')) {
    return `${BACKEND_BASE}${rawUrl}`;
  }

  return rawUrl;
}

/**
 * Consistently extracts and resolves the best cover image from an Event object.
 */
export function resolveEventCoverImage(event) {
  if (!event || typeof event !== 'object') {
    return DEFAULT_EVENT_BANNER;
  }

  const candidate =
    event.coverImage?.url ||
    event.coverImage?.secure_url ||
    (typeof event.coverImage === 'string' ? event.coverImage : '') ||
    event.coverImageUrl ||
    event.bannerImage ||
    event.imageUrl ||
    event.thumbnail?.url ||
    event.thumbnail?.secure_url ||
    (typeof event.thumbnail === 'string' ? event.thumbnail : '') ||
    event.additionalImages?.[0]?.url ||
    '';

  return getEventImageUrl(candidate);
}

/**
 * Image onError handler to avoid broken images across cards and details pages.
 */
export function handleImageFallback(e, customFallback = DEFAULT_EVENT_BANNER) {
  if (e?.target && e.target.src !== customFallback) {
    e.target.onerror = null; // Prevent infinite loop if fallback fails
    e.target.src = customFallback;
  }
}
