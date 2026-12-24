/**
 * A drawn stand-in for a video's first frame: a hard court from behind the
 * near baseline, projected from its real measurements. The page itself shows
 * the match's own video here.
 */

const [W, H] = [640, 360];
const [BACK, UP, FOCAL, HORIZON] = [11, 6.4, 560, -8];

/** Metres on the court (x from the centre, y from the near baseline, z up). */
const at = (x: number, y: number, z = 0) => {
  const k = FOCAL / (BACK + y);
  return [W / 2 + x * k, HORIZON + (UP - z) * k] as const;
};
const path = (...pts: (readonly [number, number])[]) =>
  pts.map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`).join(" ");

const [L, D, S] = [23.77, 5.485, 4.115];
const NET = L / 2;
const LINES: [number, number, number, number][] = [
  [-D, 0, D, 0],
  [-D, L, D, L],
  [-D, 0, -D, L],
  [D, 0, D, L],
  [-S, 0, -S, L],
  [S, 0, S, L],
  [-S, NET - 6.4, S, NET - 6.4],
  [-S, NET + 6.4, S, NET + 6.4],
  [0, NET - 6.4, 0, NET + 6.4],
];

function Player({ x, y, shirt }: { x: number; y: number; shirt: string }) {
  const [px, foot] = at(x, y);
  const m = FOCAL / (BACK + y);
  return (
    <g>
      <ellipse
        cx={px + m * 0.25}
        cy={foot}
        rx={m * 0.5}
        ry={m * 0.12}
        fill="#0b1c33"
        opacity="0.35"
      />
      <path
        d={`M${px - m * 0.17} ${foot} L${px - m * 0.08} ${foot - m * 0.85} L${px + m * 0.1} ${foot - m * 0.85} L${px + m * 0.2} ${foot}`}
        stroke="#c79a7b"
        strokeWidth={m * 0.13}
        strokeLinejoin="round"
        fill="none"
      />
      <rect
        x={px - m * 0.2}
        y={foot - m * 0.98}
        width={m * 0.42}
        height={m * 0.26}
        rx={m * 0.06}
        fill="#1b2433"
      />
      <rect
        x={px - m * 0.2}
        y={foot - m * 1.48}
        width={m * 0.42}
        height={m * 0.58}
        rx={m * 0.12}
        fill={shirt}
      />
      <path
        d={`M${px + m * 0.18} ${foot - m * 1.34} L${px + m * 0.45} ${foot - m * 1.08}`}
        stroke="#c79a7b"
        strokeWidth={m * 0.1}
        strokeLinecap="round"
      />
      <circle cx={px} cy={foot - m * 1.66} r={m * 0.13} fill="#2b2019" />
    </g>
  );
}

export function FilmStill({ className }: { className?: string }) {
  const post = at(-6.4, NET, 1.07);
  const postR = at(6.4, NET, 1.07);
  return (
    <svg
      viewBox={`0 0 ${W} ${H}`}
      className={className}
      role="img"
      aria-label="The video’s first frame"
      preserveAspectRatio="xMidYMid slice"
    >
      <rect width={W} height={H} fill="#3d6b5c" />
      <rect width={W} height={at(0, L + 6)[1]} fill="#22372f" />
      <polygon
        points={path(at(-D, 0), at(D, 0), at(D, L), at(-D, L))}
        fill="#35618f"
      />
      {LINES.map(([a, b, c, d]) => {
        const [x1, y1] = at(a, b);
        const [x2, y2] = at(c, d);
        return (
          <line
            key={`${a},${b},${c},${d}`}
            {...{ x1, y1, x2, y2 }}
            stroke="#eef3f6"
            strokeWidth="1.6"
          />
        );
      })}
      <Player x={-1.4} y={L + 0.6} shirt="#d9dde3" />
      <polygon
        points={path(at(-6.4, NET), at(6.4, NET), postR, post)}
        fill="#101a26"
        opacity="0.5"
      />
      <line
        x1={post[0]}
        y1={post[1]}
        x2={postR[0]}
        y2={postR[1]}
        stroke="#ffffff"
        strokeWidth="2.4"
      />
      <Player x={1.3} y={0.3} shirt="#e9e4d8" />
    </svg>
  );
}
