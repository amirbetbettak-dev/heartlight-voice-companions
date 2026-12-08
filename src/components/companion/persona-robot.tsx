import { useId } from "react";

import type { Persona } from "@/lib/personas";
import { cn } from "@/lib/utils";

type Props = {
  persona: Pick<Persona, "id" | "name" | "eyeShape">;
  active?: boolean;
  className?: string;
};

/** Lightweight pseudo-3D companion: layered chrome, glowing visor and CSS articulation, with no canvas/WebGL cost. */
export function PersonaRobot({ persona, active = false, className }: Props) {
  const uid = useId().replace(/:/g, "");
  const armor = `robot-armor-${uid}`;
  const chrome = `robot-chrome-${uid}`;
  const visor = `robot-visor-${uid}`;
  const glow = `robot-glow-${uid}`;
  const shadow = `robot-shadow-${uid}`;

  return (
    <svg
      viewBox="0 0 240 300"
      className={cn(
        "persona-robot h-auto w-full",
        `persona-robot-${persona.id}`,
        active && "persona-robot-selected",
        className,
      )}
      role="img"
      aria-label={`ربات متحرک ${persona.name}`}
    >
      <defs>
        <linearGradient id={armor} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="var(--robot-armor-highlight)" />
          <stop offset="0.38" stopColor="var(--robot-armor)" />
          <stop offset="0.72" stopColor="var(--robot-chrome)" />
          <stop offset="1" stopColor="var(--robot-armor-shade)" />
        </linearGradient>
        <linearGradient id={chrome} x1="0" y1="0" x2="1" y2="0">
          <stop offset="0" stopColor="var(--robot-armor-shade)" />
          <stop offset="0.45" stopColor="var(--robot-armor-highlight)" />
          <stop offset="1" stopColor="var(--robot-joint)" />
        </linearGradient>
        <radialGradient id={visor} cx="42%" cy="22%" r="88%">
          <stop offset="0" stopColor="var(--robot-visor-sheen)" />
          <stop offset="0.45" stopColor="var(--robot-visor)" />
          <stop offset="1" stopColor="var(--face-screen)" />
        </radialGradient>
        <radialGradient id={shadow}>
          <stop offset="0" stopColor="var(--glow)" stopOpacity="0.32" />
          <stop offset="1" stopColor="var(--glow)" stopOpacity="0" />
        </radialGradient>
        <filter id={glow} x="-100%" y="-100%" width="300%" height="300%">
          <feGaussianBlur stdDeviation="4" result="blur" />
          <feMerge>
            <feMergeNode in="blur" />
            <feMergeNode in="SourceGraphic" />
          </feMerge>
        </filter>
      </defs>

      <ellipse
        className="persona-robot-shadow"
        cx="120"
        cy="281"
        rx="76"
        ry="14"
        fill={`url(#${shadow})`}
      />

      <g className="persona-robot-body">
        {/* Antenna and rear ear pieces */}
        <path d="M87 43 76 20" stroke={`url(#${chrome})`} strokeWidth="7" strokeLinecap="round" />
        <path d="m155 42 8-24" stroke={`url(#${chrome})`} strokeWidth="7" strokeLinecap="round" />
        <circle cx="75" cy="18" r="5" fill="var(--glow)" filter={`url(#${glow})`} />
        <circle cx="164" cy="16" r="5" fill="var(--glow)" filter={`url(#${glow})`} />

        {/* Legs, boots and articulated joints */}
        <path
          d="m81 211-6 45 32 2 7-46Z"
          fill={`url(#${armor})`}
          stroke="var(--robot-joint)"
          strokeWidth="3"
        />
        <path
          d="m132 211 5 47 33-2-10-47Z"
          fill={`url(#${armor})`}
          stroke="var(--robot-joint)"
          strokeWidth="3"
        />
        <path
          d="M75 246q17-9 34 2l5 22q-26 13-53 1l4-15Z"
          fill={`url(#${armor})`}
          stroke="var(--robot-joint)"
          strokeWidth="3"
        />
        <path
          d="M137 248q17-11 34-2l10 10 4 15q-27 12-53-1Z"
          fill={`url(#${armor})`}
          stroke="var(--robot-joint)"
          strokeWidth="3"
        />
        <path
          d="M64 268q22 8 48-1M134 267q25 9 49 1"
          fill="none"
          stroke="var(--glow)"
          strokeWidth="5"
          strokeLinecap="round"
          filter={`url(#${glow})`}
        />
        <path
          d="m82 229 27 2M137 231l28-3"
          stroke="var(--robot-joint)"
          strokeWidth="5"
          strokeLinecap="round"
        />

        {/* Arms: one has a small greeting/reaction motion when selected */}
        <g className="persona-robot-arm">
          <circle
            cx="65"
            cy="142"
            r="18"
            fill={`url(#${armor})`}
            stroke="var(--robot-joint)"
            strokeWidth="4"
          />
          <path
            d="m53 151-16 42 22 10 19-42"
            fill={`url(#${armor})`}
            stroke="var(--robot-joint)"
            strokeWidth="4"
          />
          <circle cx="47" cy="199" r="13" fill="var(--robot-joint)" />
          <path
            d="m42 207-5 20 14 8 12-25"
            fill={`url(#${armor})`}
            stroke="var(--robot-joint)"
            strokeWidth="3"
          />
          <path
            d="m43 229-5 9m12-8-1 10m8-14 3 8"
            stroke={`url(#${chrome})`}
            strokeWidth="6"
            strokeLinecap="round"
          />
          <path d="m45 172 14 7" stroke="var(--glow)" strokeWidth="3" strokeLinecap="round" />
        </g>
        <g>
          <circle
            cx="175"
            cy="142"
            r="18"
            fill={`url(#${armor})`}
            stroke="var(--robot-joint)"
            strokeWidth="4"
          />
          <path
            d="m187 151 16 42-22 10-19-42"
            fill={`url(#${armor})`}
            stroke="var(--robot-joint)"
            strokeWidth="4"
          />
          <circle cx="193" cy="199" r="13" fill="var(--robot-joint)" />
          <path
            d="m198 207 5 20-14 8-12-25"
            fill={`url(#${armor})`}
            stroke="var(--robot-joint)"
            strokeWidth="3"
          />
          <path
            d="m197 229 5 9m-12-8 1 10m-8-14-3 8"
            stroke={`url(#${chrome})`}
            strokeWidth="6"
            strokeLinecap="round"
          />
          <path d="m181 179 14-7" stroke="var(--glow)" strokeWidth="3" strokeLinecap="round" />
        </g>

        {/* Chest and waist */}
        <path d="M78 132q42-23 84 0l8 62q-10 30-50 32-40-2-50-32Z" fill="var(--robot-joint)" />
        <path
          d="M80 130q40-18 80 0l-4 48q-36 25-72 0Z"
          fill={`url(#${armor})`}
          stroke="var(--robot-chrome)"
          strokeWidth="3"
        />
        <path
          d="m89 184 17 29 28 1 17-30q-30 17-62 0"
          fill={`url(#${armor})`}
          stroke="var(--robot-joint)"
          strokeWidth="3"
        />
        <path d="M91 147q29 13 58 0l-7 27-22 13-22-13Z" fill="var(--robot-joint)" opacity="0.9" />
        <path
          d="m120 145 12 11-12 16-12-16Z"
          fill="var(--glow)"
          filter={`url(#${glow})`}
          className="persona-robot-core"
        />
        <path
          d="M91 194q29 12 58 0"
          fill="none"
          stroke="var(--glow)"
          strokeWidth="3"
          strokeLinecap="round"
          opacity="0.75"
        />

        {/* Helmet: large chrome shell, glass visor and LED face */}
        <g className="persona-robot-head">
          <rect
            x="38"
            y="72"
            width="23"
            height="64"
            rx="11"
            fill={`url(#${chrome})`}
            stroke="var(--glow)"
            strokeWidth="3"
          />
          <rect
            x="179"
            y="72"
            width="23"
            height="64"
            rx="11"
            fill={`url(#${chrome})`}
            stroke="var(--glow)"
            strokeWidth="3"
          />
          <path
            d="M46 67q8-45 74-48 66 3 74 48l-5 58q-12 35-69 39-57-4-69-39Z"
            fill={`url(#${armor})`}
            stroke="var(--robot-joint)"
            strokeWidth="4"
          />
          <path
            d="M91 25q29-10 58 0l-6 14H97Z"
            fill={`url(#${visor})`}
            stroke="var(--robot-chrome)"
            strokeWidth="3"
          />
          <path
            d="M61 64q59-27 118 0l-4 57q-12 27-55 29-43-2-55-29Z"
            fill={`url(#${visor})`}
            stroke="var(--robot-chrome)"
            strokeWidth="4"
          />
          <path
            d="M75 60q35-15 69-8"
            fill="none"
            stroke="var(--robot-armor-highlight)"
            strokeOpacity="0.28"
            strokeWidth="5"
            strokeLinecap="round"
          />
          <path
            d="M51 91v25M189 91v25"
            stroke="var(--glow)"
            strokeWidth="6"
            strokeLinecap="round"
            filter={`url(#${glow})`}
          />

          <g
            className="persona-robot-eyes"
            fill="none"
            stroke="var(--glow)"
            strokeWidth="8"
            strokeLinecap="round"
            filter={`url(#${glow})`}
          >
            {active ? (
              <>
                <path d="M78 98q13-20 26 0" />
                <path d="M136 98q13-20 26 0" />
              </>
            ) : persona.eyeShape === "soft" ? (
              <>
                <path d="M79 94q12-8 24 0" />
                <path d="M137 94q12-8 24 0" />
              </>
            ) : (
              <>
                <path d="M80 92h22" />
                <path d="M138 92h22" />
              </>
            )}
          </g>
          <path
            d={active ? "M109 116q11 12 22 0" : "M112 116q8 6 16 0"}
            fill="none"
            stroke="var(--glow)"
            strokeWidth="5"
            strokeLinecap="round"
            filter={`url(#${glow})`}
          />
          <path
            d="M83 139q37 11 74 0"
            fill="none"
            stroke="var(--robot-armor-highlight)"
            strokeOpacity="0.42"
            strokeWidth="4"
            strokeLinecap="round"
          />
        </g>
      </g>
    </svg>
  );
}
