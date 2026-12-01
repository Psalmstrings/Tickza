/**
 * Parse a scanned QR code payload (unified verification URL, legacy signed token, or manual ticket ID).
 */
export function parseScannedQR(rawInput) {
  const raw = (rawInput || '').toString().trim();
  if (!raw) {
    return { isUrl: false, ticketRef: '', qrToken: '', raw: '' };
  }

  if (/^https?:\/\//i.test(raw) || raw.startsWith('/check-in/verify/') || raw.startsWith('/checkin/verify/')) {
    try {
      const parsed = raw.startsWith('http') ? new URL(raw) : new URL(raw, 'https://tickza.local');
      const pathname = parsed.pathname || '';
      const verifyMatch = pathname.match(/\/check-?in\/verify\/([^/?#]+)/i);
      const queryToken =
        parsed.searchParams.get('t') ||
        parsed.searchParams.get('token') ||
        parsed.searchParams.get('qrToken') ||
        '';

      if (verifyMatch) {
        return {
          isUrl: true,
          ticketRef: decodeURIComponent(verifyMatch[1]).replace(/^#/, '').trim(),
          qrToken: queryToken.trim(),
          raw,
        };
      }

      if (pathname.includes('/tickets/')) {
        return {
          isUrl: true,
          ticketRef: decodeURIComponent(pathname.split('/tickets/').pop() || '').split('?')[0].trim(),
          qrToken: queryToken.trim(),
          raw,
        };
      }
    } catch {
      // Fall back to plain string parsing
    }
  }

  if (raw.startsWith('TICKZA-V1.') || raw.startsWith('TICKAPP-V1.')) {
    return { isUrl: false, ticketRef: '', qrToken: raw, raw };
  }

  let cleanInput = raw.replace(/^#/, '').trim();
  if (cleanInput.includes('/tickets/')) {
    cleanInput = cleanInput.split('/tickets/').pop().split('?')[0].trim();
  }

  return { isUrl: false, ticketRef: cleanInput, qrToken: '', raw };
}

/**
 * Friendly display value for scanner inputs (shows ticket number when a full URL is scanned).
 */
export function formatScannedDisplayValue(rawInput) {
  const parsed = parseScannedQR(rawInput);
  return parsed.ticketRef || parsed.qrToken || parsed.raw;
}
