import { cn } from "@/lib/utils";

/** Animated modern POS & cash drawer illustration shown when no shift is open. */
export function NoSessionIllustration({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 280 190"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      aria-hidden="true"
      className={cn("h-56 w-80 select-none sm:h-64 sm:w-[24rem]", className)}
    >
      {/* Ambient pulsing halo */}
      <circle cx="140" cy="96" r="68" fill="var(--primary)" fillOpacity="0.08">
        <animate attributeName="r" values="64;74;64" dur="4s" repeatCount="indefinite" />
        <animate attributeName="fill-opacity" values="0.06;0.14;0.06" dur="4s" repeatCount="indefinite" />
      </circle>

      {/* Slowly rotating orbital ring */}
      <circle
        cx="140"
        cy="96"
        r="78"
        stroke="var(--primary)"
        strokeOpacity="0.22"
        strokeWidth="1.25"
        strokeDasharray="4 7"
      >
        <animateTransform
          attributeName="transform"
          type="rotate"
          from="0 140 96"
          to="360 140 96"
          dur="40s"
          repeatCount="indefinite"
        />
      </circle>

      {/* Subtle ground shadow */}
      <ellipse cx="140" cy="158" rx="74" ry="8" fill="var(--foreground)" fillOpacity="0.12" />

      {/* POS Monitor stand */}
      <path
        d="M128 118 L152 118 L158 134 L122 134 Z"
        fill="var(--muted)"
        stroke="var(--border)"
        strokeWidth="1.5"
      />

      {/* POS Screen outer frame */}
      <rect
        x="86"
        y="42"
        width="108"
        height="78"
        rx="10"
        fill="var(--card)"
        stroke="var(--border)"
        strokeWidth="1.75"
      />

      {/* POS Screen inner display */}
      <rect
        x="94"
        y="50"
        width="92"
        height="62"
        rx="6"
        fill="var(--background)"
        stroke="var(--border)"
        strokeWidth="1"
      />

      {/* Screen header bar */}
      <rect x="100" y="56" width="44" height="5" rx="2.5" fill="var(--muted-foreground)" fillOpacity="0.35" />
      <circle cx="176" cy="58.5" r="3" fill="var(--primary)">
        <animate attributeName="opacity" values="0.4;1;0.4" dur="2s" repeatCount="indefinite" />
      </circle>

      {/* Barcode / item lines inside screen */}
      <g opacity="0.45">
        <rect x="102" y="69" width="3" height="22" rx="1" fill="var(--muted-foreground)" />
        <rect x="108" y="69" width="1.5" height="22" rx="0.75" fill="var(--muted-foreground)" />
        <rect x="112" y="69" width="4" height="22" rx="1" fill="var(--muted-foreground)" />
        <rect x="119" y="69" width="2" height="22" rx="1" fill="var(--muted-foreground)" />
        <rect x="124" y="69" width="3" height="22" rx="1" fill="var(--muted-foreground)" />
        <rect x="135" y="72" width="42" height="4" rx="2" fill="var(--muted-foreground)" />
        <rect x="135" y="81" width="28" height="4" rx="2" fill="var(--muted-foreground)" />
      </g>

      {/* Animated emerald scanner beam */}
      <rect x="97" y="66" width="86" height="2" rx="1" fill="var(--primary)" fillOpacity="0.85">
        <animate attributeName="y" values="66;96;66" dur="2.6s" repeatCount="indefinite" />
        <animate attributeName="fill-opacity" values="0.35;0.95;0.35" dur="2.6s" repeatCount="indefinite" />
      </rect>

      {/* Cash drawer base */}
      <rect
        x="68"
        y="134"
        width="144"
        height="22"
        rx="6"
        fill="var(--card)"
        stroke="var(--border)"
        strokeWidth="1.75"
      />
      {/* Drawer front slot & handle */}
      <line x1="78" y1="141" x2="202" y2="141" stroke="var(--border)" strokeWidth="1" />
      <rect x="124" y="145" width="32" height="5" rx="2.5" fill="var(--muted-foreground)" fillOpacity="0.5" />
      {/* Drawer status LED */}
      <circle cx="82" cy="147.5" r="2.5" fill="var(--warning)">
        <animate attributeName="opacity" values="0.35;1;0.35" dur="1.8s" repeatCount="indefinite" />
      </circle>

      {/* Floating Cash / Shift badge (top-right) */}
      <g>
        <animateTransform
          attributeName="transform"
          type="translate"
          values="0 0; 0 -6; 0 0"
          dur="3.2s"
          repeatCount="indefinite"
        />
        <rect
          x="196"
          y="34"
          width="46"
          height="46"
          rx="14"
          fill="var(--card)"
          stroke="var(--primary)"
          strokeOpacity="0.55"
          strokeWidth="1.5"
        />
        <circle cx="219" cy="57" r="13" fill="var(--primary)" fillOpacity="0.16" />
        {/* Wallet / Coin mark */}
        <path
          d="M213 54.5C213 53.1193 214.119 52 215.5 52H223.5C224.881 52 226 53.1193 226 54.5V60.5C226 61.8807 224.881 63 223.5 63H215.5C214.119 63 213 61.8807 213 60.5V54.5Z"
          stroke="var(--primary)"
          strokeWidth="1.75"
        />
        <circle cx="222" cy="57.5" r="1.5" fill="var(--primary)" />
      </g>

      {/* Floating Receipt / Bill badge (bottom-left) */}
      <g>
        <animateTransform
          attributeName="transform"
          type="translate"
          values="0 0; 0 -5; 0 0"
          dur="3.8s"
          begin="0.6s"
          repeatCount="indefinite"
        />
        <rect
          x="38"
          y="64"
          width="38"
          height="44"
          rx="10"
          fill="var(--card)"
          stroke="var(--border)"
          strokeWidth="1.5"
        />
        <rect x="46" y="74" width="22" height="3.5" rx="1.75" fill="var(--primary)" fillOpacity="0.7" />
        <rect
          x="46"
          y="82"
          width="16"
          height="3"
          rx="1.5"
          fill="var(--muted-foreground)"
          fillOpacity="0.45"
        />
        <rect
          x="46"
          y="89"
          width="20"
          height="3"
          rx="1.5"
          fill="var(--muted-foreground)"
          fillOpacity="0.45"
        />
        <rect
          x="46"
          y="96"
          width="12"
          height="3"
          rx="1.5"
          fill="var(--muted-foreground)"
          fillOpacity="0.35"
        />
      </g>

      {/* Accent floating sparkles */}
      <circle cx="64" cy="40" r="2.5" fill="var(--primary)" fillOpacity="0.6">
        <animate attributeName="opacity" values="0.2;0.9;0.2" dur="2.4s" repeatCount="indefinite" />
      </circle>
      <circle cx="226" cy="108" r="2" fill="var(--primary)" fillOpacity="0.5">
        <animate attributeName="opacity" values="0.2;0.85;0.2" dur="3s" begin="1s" repeatCount="indefinite" />
      </circle>
    </svg>
  );
}
