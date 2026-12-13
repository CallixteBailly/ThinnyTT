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

export const IconPlus: React.FC<IconProps> = ({ size = 14, className }) => (
  <svg {...baseProps(size, className)}>
    <line x1="8" y1="3" x2="8" y2="13" />
    <line x1="3" y1="8" x2="13" y2="8" />
  </svg>
);

export const IconRefresh: React.FC<IconProps> = ({ size = 14, className }) => (
  <svg {...baseProps(size, className)}>
    <path d="M13 8a5 5 0 1 1-1.5-3.5" />
    <polyline points="13 3 13 6 10 6" />
  </svg>
);

export const IconMic: React.FC<IconProps> = ({ size = 14, className }) => (
  <svg {...baseProps(size, className)}>
    <rect x="6" y="2" width="4" height="7" rx="2" />
    <path d="M4 8a4 4 0 0 0 8 0" />
    <line x1="8" y1="12" x2="8" y2="14" />
    <line x1="5.5" y1="14" x2="10.5" y2="14" />
  </svg>
);

export const IconSpeaker: React.FC<IconProps> = ({ size = 14, className }) => (
  <svg {...baseProps(size, className)}>
    <polygon points="3,6 6,6 9,3.5 9,12.5 6,10 3,10" />
    <path d="M11.5 5.5a3.5 3.5 0 0 1 0 5" />
  </svg>
);

export const IconSend: React.FC<IconProps> = ({ size = 14, className }) => (
  <svg {...baseProps(size, className)}>
    <polygon points="2.5,3 13.5,8 2.5,13 4.5,8" />
  </svg>
);

export const IconSettings: React.FC<IconProps> = ({ size = 14, className }) => (
  <svg {...baseProps(size, className)}>
    <circle cx="8" cy="8" r="2.5" />
    <line x1="8" y1="2" x2="8" y2="4" />
    <line x1="8" y1="12" x2="8" y2="14" />
    <line x1="2" y1="8" x2="4" y2="8" />
    <line x1="12" y1="8" x2="14" y2="8" />
    <line x1="3.8" y1="3.8" x2="5.2" y2="5.2" />
    <line x1="10.8" y1="10.8" x2="12.2" y2="12.2" />
    <line x1="12.2" y1="3.8" x2="10.8" y2="5.2" />
    <line x1="5.2" y1="10.8" x2="3.8" y2="12.2" />
  </svg>
);

export const IconClose: React.FC<IconProps> = ({ size = 14, className }) => (
  <svg {...baseProps(size, className)}>
    <line x1="4" y1="4" x2="12" y2="12" />
    <line x1="12" y1="4" x2="4" y2="12" />
  </svg>
);

export const IconArchive: React.FC<IconProps> = ({ size = 14, className }) => (
  <svg {...baseProps(size, className)}>
    <rect x="2" y="3" width="12" height="3" rx="1" />
    <rect x="3" y="6" width="10" height="7" rx="1" />
    <line x1="6.5" y1="9" x2="9.5" y2="9" />
  </svg>
);

export const IconDiff: React.FC<IconProps> = ({ size = 14, className }) => (
  <svg {...baseProps(size, className)}>
    <rect x="2" y="2.5" width="12" height="11" rx="1" />
    <line x1="8" y1="2.5" x2="8" y2="13.5" />
    <line x1="4" y1="6.5" x2="6" y2="6.5" />
    <line x1="10" y1="6.5" x2="12" y2="6.5" />
    <line x1="11" y1="5.5" x2="11" y2="7.5" />
  </svg>
);

export const IconStop: React.FC<IconProps> = ({ size = 14, className }) => (
  <svg {...baseProps(size, className)}>
    <rect x="4" y="4" width="8" height="8" rx="1" />
  </svg>
);

export const IconFolder: React.FC<IconProps> = ({ size = 14, className }) => (
  <svg {...baseProps(size, className)}>
    <path d="M2 4.5h4l1.5 1.5H14v7H2z" />
  </svg>
);

export const IconCheck: React.FC<IconProps> = ({ size = 14, className }) => (
  <svg {...baseProps(size, className)}>
    <polyline points="3,8.5 6.5,12 13,4.5" />
  </svg>
);

export const IconChevron: React.FC<IconProps & { open?: boolean }> = ({
  size = 14,
  className,
  open = false,
}) => (
  <svg {...baseProps(size, className)}>
    {open ? <polyline points="4,6 8,10 12,6" /> : <polyline points="6,4 10,8 6,12" />}
  </svg>
);

export const IconArrowRight: React.FC<IconProps> = ({ size = 14, className }) => (
  <svg {...baseProps(size, className)}>
    <line x1="3" y1="8" x2="12" y2="8" />
    <polyline points="8,4 12,8 8,12" />
  </svg>
);

/* Left chevron: the back button of a full page */
export const IconChevronLeft: React.FC<IconProps> = ({ size = 14, className }) => (
  <svg {...baseProps(size, className)}>
    <polyline points="10,4 6,8 10,12" />
  </svg>
);

export const IconFile: React.FC<IconProps> = ({ size = 14, className }) => (
  <svg {...baseProps(size, className)}>
    <path d="M4 2h5l3 3v9H4z" />
    <polyline points="9,2 9,5 12,5" />
  </svg>
);

export const IconCopy: React.FC<IconProps> = ({ size = 14, className }) => (
  <svg {...baseProps(size, className)}>
    <rect x="5.5" y="5.5" width="7.5" height="7.5" rx="1" />
    <path d="M3 10.5V4a1 1 0 0 1 1-1h6.5" />
  </svg>
);

export const IconAlert: React.FC<IconProps> = ({ size = 14, className }) => (
  <svg {...baseProps(size, className)}>
    <circle cx="8" cy="8" r="5.5" />
    <line x1="8" y1="5" x2="8" y2="8.5" />
    <line x1="8" y1="11" x2="8" y2="11.01" />
  </svg>
);

/* Open ring: marks work in progress without any animation */
export const IconProgress: React.FC<IconProps> = ({ size = 14, className }) => (
  <svg {...baseProps(size, className)}>
    <path d="M8 2.5a5.5 5.5 0 1 1-5.5 5.5" />
  </svg>
);

/* Thought bubble with its trailing dots: the reasoning of an agent */
export const IconReasoning: React.FC<IconProps> = ({ size = 14, className }) => (
  <svg {...baseProps(size, className)}>
    <rect x="5" y="2.5" width="8.5" height="6.5" rx="1.75" />
    <circle cx="4.4" cy="11.2" r="0.9" />
    <circle cx="2.9" cy="13.4" r="0.5" />
  </svg>
);

export const IconArrowDown: React.FC<IconProps> = ({ size = 14, className }) => (
  <svg {...baseProps(size, className)}>
    <line x1="8" y1="3" x2="8" y2="12.5" />
    <polyline points="4.5,9 8,12.5 11.5,9" />
  </svg>
);

/* Clock face: a scheduled task */
export const IconClock: React.FC<IconProps> = ({ size = 14, className }) => (
  <svg {...baseProps(size, className)}>
    <circle cx="8" cy="8" r="5.5" />
    <polyline points="8,4.5 8,8 10.5,9.5" />
  </svg>
);

/* Magnifier: the session search */
export const IconSearch: React.FC<IconProps> = ({ size = 14, className }) => (
  <svg {...baseProps(size, className)}>
    <circle cx="7" cy="7" r="4" />
    <line x1="10" y1="10" x2="13.5" y2="13.5" />
  </svg>
);
