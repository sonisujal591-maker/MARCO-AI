import React, { useId } from 'react';

/**
 * MARCO AI brand logo rebuilt as a crisp inline SVG.
 * @param {{ variant?: 'full' | 'symbol'; height?: number; className?: string }} props
 */
export function Logo({ variant = 'full', height = 36, className = '' }) {
  const uid = useId().replace(/:/g, '');
  const isSymbolOnly = variant === 'symbol';
  const viewBoxWidth = isSymbolOnly ? 120 : 372;

  const maskCrossId = `${uid}-mask-cross`;
  const maskUId = `${uid}-mask-u`;
  const loopGradId = `${uid}-loop-grad`;
  const aiGradId = `${uid}-ai-grad`;

  // Left-peak inner diagonal + bottom-center U arc (passes behind both bridges)
  const innerWavePath =
    'M 30.5 11.5 C 35.5 11.8 40 15.5 44.5 22.5 C 49.5 30.5 51 42 54 51 C 56.5 57.5 59 59.5 62.5 59 C 67 58.3 71.5 53.5 79 46';

  // Right bottom-up diagonal that tucks behind the primary "/" bridge
  const rightUnderBridgePath = 'M 83.5 48 L 60 31.5';

  // Primary outer M-loop + unbroken "/" bridge + right outer leg -> bottom-right turn
  const primaryRibbonPath =
    'M 30.5 11.5 C 25.5 11.2 20.5 14 17.5 23 L 12 42 C 9.5 53 13.5 59 20 59 C 25.5 59 30.5 54.5 37.5 48 L 84 15.5 C 89.2 12 94 11 98 13.5 C 102 16 104.5 21 106.5 29.5 L 109 42 C 111.5 53 107.5 59 101 59 C 95.5 59 90.5 54.5 83.5 48';

  // Knockout path along the "/" bridge so the right "\" stroke has a crisp dark gap
  const bridgeKnockoutPath = 'M 37.5 48 L 84 15.5';

  return (
    <svg
      role="img"
      aria-label="MARCO AI"
      viewBox={`0 0 ${viewBoxWidth} 72`}
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={`inline-block shrink-0 select-none w-auto ${className}`.trim()}
      style={className ? undefined : { height: `${height}px`, width: 'auto' }}
    >
      <defs>
        {/* Horizontal coral-orange -> soft peach/grey -> sky-blue gradient across symbol */}
        <linearGradient
          id={loopGradId}
          x1="10"
          y1="40"
          x2="110"
          y2="30"
          gradientUnits="userSpaceOnUse"
        >
          <stop offset="0%" stopColor="#FF7A4D" />
          <stop offset="32%" stopColor="#FF9266" />
          <stop offset="48%" stopColor="#EFB79E" />
          <stop offset="60%" stopColor="#C8D5E2" />
          <stop offset="76%" stopColor="#7DCBF5" />
          <stop offset="100%" stopColor="#6CC8F5" />
        </linearGradient>

        {/* Horizontal coral-orange to sky-blue gradient for the "AI" wordmark */}
        <linearGradient id={aiGradId} x1="0%" y1="0%" x2="100%" y2="0%">
          <stop offset="0%" stopColor="#FF7A4D" />
          <stop offset="50%" stopColor="#E6B29C" />
          <stop offset="100%" stopColor="#6CC8F5" />
        </linearGradient>

        {/* Mask cutting a clean transparent gap where right "\" approaches "/" bridge */}
        <mask id={maskCrossId}>
          <rect x="0" y="0" width="120" height="72" fill="#FFFFFF" />
          <path
            d={bridgeKnockoutPath}
            stroke="#000000"
            strokeWidth="17.5"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </mask>

        {/* Mask cutting a clean transparent gap where bottom-center U passes under right "\" */}
        <mask id={maskUId}>
          <rect x="0" y="0" width="120" height="72" fill="#FFFFFF" />
          <path
            d={rightUnderBridgePath}
            stroke="#000000"
            strokeWidth="17.5"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </mask>
      </defs>

      {/* Interlocking rounded M-shaped infinity symbol */}
      <g>
        <path
          d={innerWavePath}
          stroke={`url(#${loopGradId})`}
          strokeWidth="10.5"
          strokeLinecap="round"
          strokeLinejoin="round"
          mask={`url(#${maskUId})`}
        />
        <path
          d={rightUnderBridgePath}
          stroke={`url(#${loopGradId})`}
          strokeWidth="10.5"
          strokeLinecap="round"
          strokeLinejoin="round"
          mask={`url(#${maskCrossId})`}
        />
        <path
          d={primaryRibbonPath}
          stroke={`url(#${loopGradId})`}
          strokeWidth="10.5"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </g>

      {/* Bold geometric wordmark ("MARCO" white + "AI" coral-to-sky-blue gradient) */}
      {!isSymbolOnly && (
        <g>
          <text
            x="148"
            y="50.5"
            fill="#FFFFFF"
            fontFamily="Inter, Montserrat, system-ui, -apple-system, sans-serif"
            fontSize="43"
            fontWeight="700"
            letterSpacing="-1.1"
          >
            MARCO
          </text>
          <text
            x="318"
            y="50.5"
            fill={`url(#${aiGradId})`}
            fontFamily="Inter, Montserrat, system-ui, -apple-system, sans-serif"
            fontSize="43"
            fontWeight="600"
            letterSpacing="-0.8"
          >
            AI
          </text>
        </g>
      )}
    </svg>
  );
}

export default Logo;
