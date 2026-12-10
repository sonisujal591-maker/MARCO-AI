import React from 'react';

interface MarcoLogoProps {
  size?: number;
  className?: string;
}

/**
 * MARCO AI geometric "M" mark in signature copper (#E07A5F).
 */
export const MarcoLogo: React.FC<MarcoLogoProps> = ({ size = 28, className = '' }) => {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 36 36"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={className}
      aria-hidden="true"
    >
      <rect
        x="1.5"
        y="1.5"
        width="33"
        height="33"
        rx="9"
        className="fill-[#1C1814] dark:fill-[#1A1714] stroke-[#E07A5F]/45"
        strokeWidth="1.5"
      />
      <path
        d="M8.5 25.5V10.5H12.2L18 19.1L23.8 10.5H27.5V25.5H24.1V16.4L18.9 24H17.1L11.9 16.4V25.5H8.5Z"
        fill="#E07A5F"
      />
    </svg>
  );
};
