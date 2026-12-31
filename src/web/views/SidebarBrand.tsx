import pkg from '../../../package.json'

function BrandTruck({ className }: { className?: string }) {
  return (
    <svg
      className={className}
      viewBox="0 0 112 58"
      fill="none"
      aria-hidden="true"
      focusable="false"
    >
      <defs>
        <linearGradient id="sidebar-brand-truck-fade" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#ffffff" stopOpacity="1" />
          <stop offset="0.333" stopColor="#ffffff" stopOpacity="1" />
          <stop offset="0.4" stopColor="#ffffff" stopOpacity="0.4" />
          <stop offset="0.8" stopColor="#ffffff" stopOpacity="0.1" />
          <stop offset="1" stopColor="#ffffff" stopOpacity="0" />
        </linearGradient>
        <mask
          id="sidebar-brand-truck-fade-mask"
          maskUnits="userSpaceOnUse"
          x="0"
          y="0"
          width="112"
          height="58"
        >
          <rect width="112" height="58" fill="url(#sidebar-brand-truck-fade)" />
        </mask>
      </defs>
      <g mask="url(#sidebar-brand-truck-fade-mask)">
        <path
          d="M1.5 20h8M5.5 30h6"
          stroke="#86a9bf"
          strokeWidth="2.4"
          strokeLinecap="round"
          opacity="0.8"
        />
        <ellipse cx="55" cy="53.5" rx="46" ry="3.4" fill="#306785" opacity="0.13" />
        <rect x="8" y="38" width="8" height="4.2" rx="1.8" fill="#2a5670" />
        <rect
          x="14"
          y="9"
          width="58"
          height="30"
          rx="4"
          fill="#dcebf5"
          stroke="#306785"
          strokeWidth="2"
        />
        <path d="M18.5 12.4h49" stroke="#ffffff" strokeWidth="1.5" strokeLinecap="round" opacity="0.75" />
        <path d="M18 35h50" stroke="#a7c5d7" strokeWidth="1.4" strokeLinecap="round" />
        <path
          d="M72 18h16c2.2 0 4.2 1 5.6 2.6l7 8.4c1 1.2 1.6 2.7 1.6 4.2V37a2 2 0 0 1-2 2H72z"
          fill="#3c7d9f"
          stroke="#2c5b76"
          strokeWidth="2"
          strokeLinejoin="round"
        />
        <path
          d="M77 22h9c1.4 0 2.7.6 3.6 1.6l4.4 5.9H77z"
          fill="#f2f9fd"
          stroke="#2c5b76"
          strokeWidth="1.4"
          strokeLinejoin="round"
        />
        <path d="M80.3 32.7h4.4" stroke="#e7f2f9" strokeWidth="1.8" strokeLinecap="round" />
        <rect x="97.4" y="32.5" width="4.8" height="4.2" rx="1.8" fill="#f5c45a" stroke="#2c5b76" strokeWidth="0.9" />
        <rect x="99.5" y="38" width="8" height="4.2" rx="1.8" fill="#2a5670" />
        <circle cx="32" cy="44.5" r="8" fill="#2a5670" />
        <circle cx="32" cy="44.5" r="4.4" fill="#dcebf5" />
        <circle cx="32" cy="44.5" r="1.9" fill="#2a5670" />
        <circle cx="86" cy="44.5" r="8" fill="#2a5670" />
        <circle cx="86" cy="44.5" r="4.4" fill="#dcebf5" />
        <circle cx="86" cy="44.5" r="1.9" fill="#2a5670" />
      </g>
    </svg>
  )
}

export default function SidebarBrand() {
  return (
    <div className="sidebar-logo">
      <BrandTruck className="sidebar-logo-truck" />
      <div className="sidebar-logo-wordmark">
        MyRepository <span className="logo-version">v{pkg.version}</span>
      </div>
    </div>
  )
}
