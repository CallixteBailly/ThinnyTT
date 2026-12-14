import React from "react";

interface IconProps {
  size?: number;
  className?: string;
}

const baseProps = (size: number, className?: string): React.SVGProps<SVGSVGElement> => ({
  width: size,
  height: size,
  viewBox: "0 0 16 16",
  fill: "none",
  stroke: "currentColor",
  strokeWidth: 1.5,
  strokeLinecap: "round",
  strokeLinejoin: "round",
  className,
  "aria-hidden": true,
});

export const IconChat: React.FC<IconProps> = ({ size = 15, className }) => (
  <svg {...baseProps(size, className)}>
    <path d="M2.5 3.5h11a1 1 0 0 1 1 1v6.5a1 1 0 0 1-1 1H6.2L3 14v-2H2.5a1 1 0 0 1-1-1V4.5a1 1 0 0 1 1-1z" />
  </svg>
);

export const IconChart: React.FC<IconProps> = ({ size = 15, className }) => (
  <svg {...baseProps(size, className)}>
    <line x1="2.5" y1="13" x2="13.5" y2="13" />
    <polyline points="3,10.5 6.2,7.2 9.2,9 13,4" />
    <polyline points="10.5,4 13,4 13,6.5" />
  </svg>
);

export const IconMemory: React.FC<IconProps> = ({ size = 15, className }) => (
  <svg {...baseProps(size, className)}>
    <path d="M4 2.5h8a1 1 0 0 1 1 1V13.5L8 10.6 3 13.5V3.5a1 1 0 0 1 1-1z" />
  </svg>
);

export const IconShield: React.FC<IconProps> = ({ size = 15, className }) => (
  <svg {...baseProps(size, className)}>
    <path d="M8 2.2l5 2v3.6c0 3-2.1 5.2-5 6-2.9-.8-5-3-5-6V4.2l5-2z" />
  </svg>
);

export const IconSpark: React.FC<IconProps> = ({ size = 15, className }) => (
  <svg {...baseProps(size, className)}>
    <path d="M8 2l1.6 4.4L14 8l-4.4 1.6L8 14l-1.6-4.4L2 8l4.4-1.6L8 2z" />
  </svg>
);

export const IconSliders: React.FC<IconProps> = ({ size = 15, className }) => (
  <svg {...baseProps(size, className)}>
    <line x1="2.5" y1="4.5" x2="13.5" y2="4.5" />
    <circle cx="6" cy="4.5" r="1.4" fill="currentColor" />
    <line x1="2.5" y1="8" x2="13.5" y2="8" />
    <circle cx="10.5" cy="8" r="1.4" fill="currentColor" />
    <line x1="2.5" y1="11.5" x2="13.5" y2="11.5" />
    <circle cx="5" cy="11.5" r="1.4" fill="currentColor" />
  </svg>
);

export const IconDownload: React.FC<IconProps> = ({ size = 14, className }) => (
  <svg {...baseProps(size, className)}>
    <line x1="8" y1="2.5" x2="8" y2="10" />
    <polyline points="5,7.2 8,10.2 11,7.2" />
    <path d="M3 11.5v1.5h10v-1.5" />
  </svg>
);

export const IconUpload: React.FC<IconProps> = ({ size = 14, className }) => (
  <svg {...baseProps(size, className)}>
    <line x1="8" y1="10.2" x2="8" y2="2.8" />
    <polyline points="5,5.6 8,2.6 11,5.6" />
    <path d="M3 11.5v1.5h10v-1.5" />
  </svg>
);

export const IconEdit: React.FC<IconProps> = ({ size = 14, className }) => (
  <svg {...baseProps(size, className)}>
    <path d="M11 2.8l2.2 2.2-7.2 7.2-2.8.6.6-2.8L11 2.8z" />
  </svg>
);

export const IconSidebar: React.FC<IconProps> = ({ size = 15, className }) => (
  <svg {...baseProps(size, className)}>
    <rect x="2" y="2.5" width="12" height="11" rx="1.5" />
    <line x1="6" y1="2.5" x2="6" y2="13.5" />
  </svg>
);

export const IconRotate: React.FC<IconProps> = ({ size = 14, className }) => (
  <svg {...baseProps(size, className)}>
    <path d="M3 8a5 5 0 1 0 1.4-3.5" />
    <polyline points="3 2.8 3 5.8 6 5.8" />
  </svg>
);

export const IconMoon: React.FC<IconProps> = ({ size = 14, className }) => (
  <svg {...baseProps(size, className)}>
    <path d="M12.2 9.8A5.2 5.2 0 0 1 6.2 3.8a5.2 5.2 0 1 0 6 6z" />
  </svg>
);
