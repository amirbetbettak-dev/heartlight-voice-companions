import { useEffect, useId, useRef, useState, type RefObject } from "react";

import type { AudioLevels } from "@/hooks/use-audio-levels";
import type { FaceExpression } from "@/lib/emotion";
import type { Persona } from "@/lib/personas";
import { cn } from "@/lib/utils";

export type FaceState = "idle" | "connecting" | "listening" | "thinking" | "speaking";

type Props = {
  persona: Pick<Persona, "eyeShape">;
  state: FaceState;
  expression: FaceExpression;
  levels?: RefObject<AudioLevels>;
  /** Simulated mouth movement while a typed reply streams in. */
  textSpeaking?: boolean;
  className?: string;
  size?: "lg" | "sm" | "xs";
};

const EYE = { round: { w: 50, h: 58, r: 25 }, pill: { w: 42, h: 66, r: 21 }, soft: { w: 52, h: 56, r: 16 } };

type Pose = { upper: number; angle: number; lower: number; scale: number; gazeX: number; gazeY: number; smile: number };

function poseFor(state: FaceState, expression: FaceExpression): Pose {
  const base: Pose = { upper: 0, angle: 0, lower: 0, scale: 1, gazeX: 0, gazeY: 0, smile: 6 };
  const byExpression: Record<FaceExpression, Partial<Pose>> = {
    neutral: {},
    happy: { lower: 30, smile: 15, scale: 1.04 },
    playful: { lower: 22, smile: 17, scale: 1.06, gazeX: 8, angle: -8 },
    empathetic: { upper: 14, angle: 16, smile: -2, gazeY: 4 },
    concerned: { upper: 10, angle: -12, smile: 0 },
    curious: { scale: 1.09, gazeX: -7, smile: 5 },
  };
  const byState: Record<FaceState, Partial<Pose>> = {
    idle: {},
    connecting: { gazeY: -6, upper: 6 },
    listening: { scale: 1.07, gazeY: -2 },
    thinking: { gazeX: 10, gazeY: -10, upper: 6, smile: 4 },
    speaking: {},
  };
  return { ...base, ...byExpression[expression], ...byState[state] };
}

export function RobotFace({ persona, state, expression, levels, textSpeaking, className, size = "lg" }: Props) {
  const [blink, setBlink] = useState(false);
  const [mouth, setMouth] = useState(0);
  const [micPulse, setMicPulse] = useState(0);
  const stateRef = useRef(state);
  stateRef.current = state;
  const textRef = useRef(textSpeaking);
  textRef.current = textSpeaking;

  // Natural blinking at random intervals.
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    const schedule = () => {
      timer = setTimeout(() => {
        setBlink(true);
        setTimeout(() => setBlink(false), 140);
        schedule();
      }, 2200 + Math.random() * 3800);
    };
    schedule();
    return () => clearTimeout(timer);
  }, []);

  // Idle life: the eyes wander and glance around now and then.
  const [wander, setWander] = useState({ x: 0, y: 0 });
  useEffect(() => {
    if (size === "xs") return;
    let timer: ReturnType<typeof setTimeout>;
    const schedule = () => {
      timer = setTimeout(() => {
        const calm = stateRef.current === "idle" || stateRef.current === "listening";
        const range = stateRef.current === "idle" ? 1 : 0.4;
        setWander(
          calm && Math.random() < 0.75
            ? { x: (Math.random() * 2 - 1) * 9 * range, y: (Math.random() * 2 - 1) * 5 * range }
            : { x: 0, y: 0 },
        );
        schedule();
      }, 1600 + Math.random() * 2600);
    };
    schedule();
    return () => clearTimeout(timer);
  }, [size]);

  // Mouth and listening pulse follow live audio levels.
  useEffect(() => {
    let frame = 0;
    let last = 0;
    const loop = (time: number) => {
      frame = requestAnimationFrame(loop);
      if (time - last < 33) return;
      last = time;
      const live = levels?.current;
      let open = 0;
      if (textRef.current) {
        open = 0.25 + 0.35 * Math.abs(Math.sin(time / 90)) * Math.abs(Math.sin(time / 233));
      } else if (live) {
        open = live.speaker > 0.03 ? Math.min(1, live.speaker * 1.4) : 0;
      }
      setMouth((previous) => (Math.abs(previous - open) > 0.02 ? open : previous));
      const mic = stateRef.current === "listening" && live ? Math.min(1, live.mic * 1.5) : 0;
      setMicPulse((previous) => (Math.abs(previous - mic) > 0.03 ? mic : previous));
    };
    frame = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(frame);
  }, [levels]);

  const pose = poseFor(state, expression);
  const eye = EYE[persona.eyeShape];
  const eyeScaleY = blink ? 0.08 : pose.scale + micPulse * 0.06;
  const eyeScaleX = pose.scale + micPulse * 0.04;
  const headTilt =
    state === "listening"
      ? -6 - micPulse * 4
      : state === "thinking"
        ? 6
        : expression === "playful"
          ? -5
          : expression === "curious"
            ? 5
            : 0;
  const smirkOffset = expression === "playful" ? 6 : 0;

  // Mouth path: a smile curve that opens with speech loudness.
  const open = mouth * 24;
  const width = 58 + mouth * 12;
  const left = 150 - width / 2;
  const right = 150 + width / 2;
  const y = 212;
  const curve = pose.smile;
  const mouthPath = `M ${left} ${y + smirkOffset * 0.4} Q 150 ${y + curve} ${right} ${y - smirkOffset} Q 150 ${y + curve + open * 2} ${left} ${y + smirkOffset * 0.4} Z`;

  const uid = useId().replace(/:/g, "");
  const glowId = `face-glow-${uid}`;
  const shellId = `face-shell-${uid}`;
  const showHalo = state === "listening" || state === "speaking" || state === "connecting" || state === "thinking";

  return (
    <div
      className={cn(
        "relative aspect-square select-none",
        size === "lg" && "w-[min(78vw,22rem)]",
        size === "sm" && "w-28",
        size === "xs" && "w-14",
        className,
      )}
      role="img"
      aria-label="چهره‌ی همدم"
    >
      {size !== "xs" && (
        <>
          <div
            className="absolute inset-[6%] rounded-[38%] bg-glow-soft blur-2xl"
            style={{ animation: "halo-breathe 4.5s ease-in-out infinite" }}
          />
          {showHalo && (
            <div
              className="absolute inset-[3%] rounded-[40%] border-2 border-glow/50"
              style={{ animation: `halo-ripple ${state === "speaking" ? 1.1 : state === "thinking" ? 1.4 : 2}s ease-out infinite` }}
            />
          )}
        </>
      )}
      <svg
        viewBox="0 0 300 300"
        className="relative h-full w-full drop-shadow-2xl"
        style={{
          animation: size !== "xs" ? "robot-float 4.2s ease-in-out infinite" : undefined,
        }}
      >
        <defs>
          <filter id={glowId} x="-50%" y="-50%" width="200%" height="200%">
            <feGaussianBlur stdDeviation="5" result="blur" />
            <feMerge>
              <feMergeNode in="blur" />
              <feMergeNode in="SourceGraphic" />
            </feMerge>
          </filter>
          <linearGradient id={shellId} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor="var(--face-shell-edge)" />
            <stop offset="1" stopColor="var(--face-shell)" />
          </linearGradient>
        </defs>
        <g
          style={{
            transformOrigin: "150px 160px",
            transform: `rotate(${headTilt}deg)`,
            transition: "transform 480ms cubic-bezier(0.34, 1.4, 0.64, 1)",
          }}
        >
          {/* Playful spring antenna */}
          <path d="M 150 44 Q 156 26 150 18" fill="none" stroke="var(--face-shell-edge)" strokeWidth="6" strokeLinecap="round" />
          <circle cx="150" cy="15" r="8" fill="var(--glow)" filter={`url(#${glowId})`} opacity={state === "idle" ? 0.65 : 1} />
          {/* Cute side ear pods */}
          <rect x="10" y="122" width="18" height="58" rx="9" fill={`url(#${shellId})`} stroke="var(--glow)" strokeOpacity="0.4" />
          <rect x="272" y="122" width="18" height="58" rx="9" fill={`url(#${shellId})`} stroke="var(--glow)" strokeOpacity="0.4" />
          {/* Head shell and frosted visor screen */}
          <rect x="24" y="42" width="252" height="226" rx="88" fill={`url(#${shellId})`} />
          <rect x="24.5" y="42.5" width="251" height="225" rx="87.5" fill="none" stroke="var(--glow)" strokeOpacity="0.45" />
          <rect x="44" y="64" width="212" height="184" rx="72" fill="var(--face-screen)" />
          {/* Icy glass sheen on visor */}
          <path d="M 86 74 Q 150 66 214 74" fill="none" stroke="white" strokeOpacity="0.16" strokeWidth="4" strokeLinecap="round" />

        {[-1, 1].map((side) => {
          const cx = 150 + side * 48;
          const cy = 142;
          const wink = expression === "playful" && side === 1 && !blink;
          return (
            <g
              key={side}
              style={{
                transform: `translate(${cx + pose.gazeX + wander.x}px, ${cy + pose.gazeY + wander.y}px)`,
                transition: "transform 420ms cubic-bezier(0.34, 1.3, 0.64, 1)",
              }}
            >
              <g className="face-part" style={{ transform: `scale(${eyeScaleX}, ${wink ? 0.16 : eyeScaleY})` }}>
                <rect
                  x={-eye.w / 2}
                  y={-eye.h / 2}
                  width={eye.w}
                  height={eye.h}
                  rx={eye.r}
                  fill="var(--glow)"
                  filter={`url(#${glowId})`}
                />
                <circle cx={-eye.w / 5} cy={-eye.h / 4.5} r={5} fill="var(--face-screen)" opacity="0.35" />
                <circle cx={eye.w / 5} cy={-eye.h / 5} r={2.5} fill="white" opacity="0.65" />
                {/* Upper lid tilts for empathy / concern */}
                <rect
                  className="face-part"
                  x={-eye.w}
                  y={-eye.h / 2 - 50}
                  width={eye.w * 2}
                  height={50}
                  fill="var(--face-screen)"
                  style={{ transform: `translateY(${pose.upper}px) rotate(${pose.angle * side}deg)` }}
                />
                {/* Lower lid rises into happy crescents */}
                <ellipse
                  className="face-part"
                  cx={0}
                  cy={eye.h / 2 + 34}
                  rx={eye.w}
                  ry={36}
                  fill="var(--face-screen)"
                  style={{ transform: `translateY(${-pose.lower}px)` }}
                />
              </g>
            </g>
          );
        })}

        {state === "thinking" ? (
          <g fill="var(--glow)" filter={`url(#${glowId})`}>
            {[0, 1, 2, 3, 4].map((index) => (
              <rect
                key={index}
                x={124 + index * 12}
                y={200}
                width={6}
                height={24}
                rx={3}
                style={{
                  transformOrigin: `${127 + index * 12}px 212px`,
                  animation: `wave-pulse 1s ease-in-out ${index * 0.12}s infinite`,
                }}
              />
            ))}
          </g>
        ) : (
          <path
            d={mouthPath}
            fill="var(--glow)"
            stroke="var(--glow)"
            strokeWidth="7"
            strokeLinejoin="round"
            strokeLinecap="round"
            filter={`url(#${glowId})`}
          />
        )}
        {/* Cheeks when happy */}
        {expression === "happy" && (
          <g fill="var(--glow)" opacity="0.18">
            <ellipse cx="78" cy="190" rx="16" ry="8" />
            <ellipse cx="222" cy="190" rx="16" ry="8" />
          </g>
        )}
        {expression === "playful" && (
          <g fill="var(--glow)" opacity="0.22">
            <ellipse cx="82" cy="192" rx="16" ry="8" />
            <ellipse cx="218" cy="192" rx="16" ry="8" />
          </g>
        )}
        </g>
      </svg>
    </div>
  );
}
