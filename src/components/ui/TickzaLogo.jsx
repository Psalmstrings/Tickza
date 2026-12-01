import React, { useId } from 'react';

const BRAND_BLUE = '#2457FF';
const BRAND_ORANGE = '#FF6B2B';
const BRAND_NAVY = '#0B1126';

const SIZE_MAP = {
  sm: 24,
  md: 32,
  lg: 40,
};

/**
 * Tickza Official Brand Logo Component
 * Features the official two-tone Royal Blue (#2457FF) + Attention Orange (#FF6B2B)
 * geometric mark paired with the bold Tickza wordmark.
 */
export default function TickzaLogo({
  height,
  size = 'md',
  variant = 'auto', // 'auto' | 'light' | 'dark'
  color,
  iconOnly = false,
  className = '',
  style = {},
}) {
  const uid = useId().replace(/:/g, '');
  const resolvedHeight = height !== undefined ? height : (SIZE_MAP[size] || 32);

  const isLightWordmark =
    variant === 'dark' ||
    color === '#FFFFFF' ||
    color === '#ffffff' ||
    color === 'white';

  const wordmarkColor = isLightWordmark ? '#FFFFFF' : BRAND_NAVY;
  const maskId = `tickza-mark-mask-${uid}`;
  const wedgeClipId = `tickza-wedge-clip-${uid}`;

  const MarkSvg = (
    <svg
      width={resolvedHeight}
      height={resolvedHeight}
      viewBox="0 0 1035 1035"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={iconOnly ? className : undefined}
      style={
        iconOnly
          ? { display: 'inline-block', verticalAlign: 'middle', flexShrink: 0, ...style }
          : { flexShrink: 0 }
      }
      aria-hidden={!iconOnly}
    >
      <defs>
        <mask id={maskId}>
          <rect x="-100" y="-100" width="1300" height="1300" fill="white" />
          <path
            d="M 1133.9 1114.7 C 1082.1 1166.6 998.0 1166.6 946.1 1114.7 L 465.6 634.2 C 413.7 582.3 413.7 498.2 465.6 446.4 C 517.4 394.5 601.5 394.5 653.4 446.4 L 1133.9 926.9 C 1185.8 978.8 1185.8 1062.8 1133.9 1114.7 Z"
            fill="black"
          />
          <path
            d="M 96.6 814.1 C 43.2 760.8 43.2 674.3 96.6 621.0 L 767.9 -50.3 C 821.2 -103.7 907.7 -103.7 961.0 -50.3 C 1014.4 3.0 1014.4 89.5 961.0 142.8 L 289.7 814.1 C 236.4 867.5 149.9 867.5 96.6 814.1 Z"
            fill="black"
          />
        </mask>
        <clipPath id={wedgeClipId}>
          <polygon points="465,445 1100,-190 1100,1080" />
        </clipPath>
      </defs>

      <g mask={`url(#${maskId})`}>
        {/* Main Royal Blue Body */}
        <path
          d="M 187.5 0.0 L 846.7 0.0 C 896.4 0.0 944.1 19.8 979.3 54.9 C 1014.4 90.1 1034.2 137.8 1034.2 187.5 L 1034.2 846.7 C 1034.2 896.4 1014.4 944.1 979.3 979.3 C 944.1 1014.5 896.4 1034.2 846.7 1034.2 L 187.5 1034.2 C 83.9 1034.2 -0.0 950.3 -0.0 846.7 L -0.0 187.5 C -0.0 83.9 83.9 0.0 187.5 0.0 Z"
          fill={BRAND_BLUE}
        />
        {/* Attention Orange Right Wedge */}
        <path
          d="M 187.5 0.0 L 846.7 0.0 C 896.4 0.0 944.1 19.8 979.3 54.9 C 1014.4 90.1 1034.2 137.8 1034.2 187.5 L 1034.2 846.7 C 1034.2 896.4 1014.4 944.1 979.3 979.3 C 944.1 1014.5 896.4 1034.2 846.7 1034.2 L 187.5 1034.2 C 83.9 1034.2 -0.0 950.3 -0.0 846.7 L -0.0 187.5 C -0.0 83.9 83.9 0.0 187.5 0.0 Z"
          fill={BRAND_ORANGE}
          clipPath={`url(#${wedgeClipId})`}
        />
      </g>
    </svg>
  );

  if (iconOnly) {
    return MarkSvg;
  }

  return (
    <div
      className={className}
      style={{
        display: 'inline-flex',
        alignItems: 'center',
        gap: `${Math.max(7, Math.round((typeof resolvedHeight === 'number' ? resolvedHeight : 32) * 0.28))}px`,
        textDecoration: 'none',
        userSelect: 'none',
        ...style,
      }}
    >
      {MarkSvg}
      <span
        style={{
          fontFamily: "'Poppins', -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif",
          fontSize: `${typeof resolvedHeight === 'number' ? resolvedHeight * 0.78 : 26}px`,
          fontWeight: 900,
          color: wordmarkColor,
          letterSpacing: '-0.04em',
          lineHeight: 1,
          display: 'inline-block',
        }}
      >
        Tickza
      </span>
    </div>
  );
}
