import { useId } from "react";

// A lorry driving through hill country. Each strip is drawn twice, side by side, and slides
// by one width, so the loop has no seam. The movement is in styles.css.
const WIDTH = 1440;

type Wave = [cycles: number, height: number];

function ridge(base: number, waves: Wave[], shift: number): string {
  const y = (x: number) =>
    base - waves.reduce((sum, [n, h]) => sum + h * Math.sin((2 * Math.PI * n * x) / WIDTH + shift * n), 0);
  const points = Array.from({ length: 97 }, (_, i) => `${i * 30} ${Math.round(y(i * 30))}`);
  return `M${points.join("L")}V900H0Z`;
}

const HILLS = [
  { fill: "var(--hill1)", seconds: 120, path: ridge(470, [[1, 60], [2, 46], [5, 14]], 1.1) },
  { fill: "var(--hill2)", seconds: 70, path: ridge(560, [[1, 42], [3, 34], [4, 12]], 2.3) },
  { fill: "var(--hill3)", seconds: 40, path: ridge(640, [[2, 34], [3, 18]], 0.6) },
];
const TEA_ROWS = [672, 694, 718].map((y) =>
  `M0 ${y}Q180 ${y - 26} 360 ${y}` +
  Array.from({ length: 7 }, (_, i) => `T${(i + 2) * 360} ${y}`).join(""));
const STARS = Array.from({ length: 46 }, (_, i) => ({
  x: (i * 337) % WIDTH, y: (i * 149) % 380, r: 1 + (i % 3) * 0.7,
}));
const TREES = [{ x: 150, size: 1 }, { x: 1010, size: 1.25 }, { x: 1190, size: 0.85 }];

function Tree({ x, size }: { x: number; size: number }) {
  return (
    <g transform={`translate(${x} 762) scale(${size})`}>
      <path d="M-4 0Q2 -70 14 -128L22 -126Q12 -66 6 0Z" fill="var(--trunk)" />
      <path fill="var(--palm)" d="M18 -128Q-20 -160 -62 -122Q-24 -140 18 -124ZM18 -128Q-8 -182 -52 -178Q-12 -164 18 -124ZM18 -128Q30 -184 76 -178Q38 -164 20 -124ZM18 -128Q58 -160 98 -118Q56 -138 18 -122ZM18 -128Q46 -124 62 -80Q36 -110 16 -122Z" />
    </g>
  );
}

function NoLorries({ x }: { x: number }) {
  return (
    <g transform={`translate(${x} 560)`}>
      <rect x="-5" y="44" width="10" height="150" fill="var(--post)" />
      <circle r="50" fill="#fff" stroke="var(--sign)" strokeWidth="13" />
      <g fill="#17262b">
        <path d="M24 14V-12H6V14ZM2 14V-4H-12L-22 6V14Z" />
        <circle cx="-12" cy="17" r="5.5" />
        <circle cx="15" cy="17" r="5.5" />
      </g>
    </g>
  );
}

function Lorry() {
  return (
    <>
      <g className="bob">
        <rect x="118" y="6" width="276" height="150" rx="8" fill="var(--box)" />
        <rect x="118" y="6" width="276" height="26" rx="8" fill="var(--box-top)" />
        <path d="M164 40V146M210 40V146M256 40V146M302 40V146M348 40V146" stroke="var(--box-line)" strokeWidth="3" />
        <path d="M12 176V116Q12 104 20 94L46 58Q54 48 68 48H110V176Z" fill="var(--cab)" />
        <path d="M12 176V150H110V176Z" fill="var(--cab-low)" />
        <path d="M30 104L54 68Q58 62 66 62H92V104Z" fill="var(--glass)" />
        <path d="M66 62H76L52 104H42Z" fill="#fff" opacity=".45" />
        <rect x="86" y="116" width="16" height="5" rx="2.5" fill="var(--cab-low)" />
        <rect x="8" y="140" width="12" height="16" rx="4" fill="var(--lamp)" />
        <rect y="168" width="400" height="14" rx="4" fill="var(--chassis)" />
      </g>
      {[66, 282, 346].map((x) => (
        <g key={x} transform={`translate(${x} 184)`}>
          <circle r="29" fill="var(--tyre)" />
          <g className="wheel">
            <circle r="15" fill="var(--hub)" />
            <path d="M-15 0H15M0 -15V15" stroke="var(--tyre)" strokeWidth="4" />
          </g>
        </g>
      ))}
    </>
  );
}

/** `lorryAt` is how far along the 1440-wide picture the lorry stays. */
export function Scene({ lorryAt }: { lorryAt: number }) {
  const id = useId();
  return (
    <svg className="scene" viewBox="0 0 1440 900" preserveAspectRatio="xMidYMax slice" aria-hidden="true">
      <defs>
        <linearGradient id={`${id}sky`} x2="0" y2="1">
          <stop stopColor="var(--sky-top)" />
          <stop offset=".75" stopColor="var(--sky-low)" />
        </linearGradient>
        <linearGradient id={`${id}beam`} x1="1" x2="0">
          <stop stopColor="#ffeeb8" stopOpacity=".65" />
          <stop offset="1" stopColor="#ffeeb8" stopOpacity="0" />
        </linearGradient>
      </defs>
      <rect width="1440" height="900" fill={`url(#${id}sky)`} />
      <g className="night" fill="#fff">
        {STARS.map(({ x, y, r }) => <circle key={x} cx={x} cy={y} r={r} />)}
      </g>
      <circle cx="1130" cy="210" r="74" fill="var(--sun)" />
      {HILLS.map(({ fill, seconds, path }) => (
        <path key={fill} className="slide" style={{ animationDuration: `${seconds}s` }} d={path} fill={fill} />
      ))}
      <g className="slide" style={{ animationDuration: "22s" }} fill="none" stroke="var(--tea)"
        strokeWidth="7" strokeDasharray="26 10" strokeLinecap="round">
        {TEA_ROWS.map((d) => <path key={d} d={d} />)}
      </g>
      <rect y="742" width="1440" height="158" fill="var(--verge)" />
      <rect y="762" width="1440" height="110" fill="var(--road)" />
      <g className="slide" style={{ animationDuration: "9s" }}>
        <path d="M0 817H2880" stroke="var(--road-line)" strokeWidth="7" strokeDasharray="60 60" />
        {[0, WIDTH].map((start) => (
          <g key={start}>
            {TREES.map(({ x, size }) => <Tree key={x} x={start + x} size={size} />)}
            <NoLorries x={start + 620} />
          </g>
        ))}
      </g>
      <g transform={`translate(${lorryAt} 622)`}>
        <path className="night" d="M12 146L-420 232H-60L12 158Z" fill={`url(#${id}beam)`} />
        <ellipse cx="206" cy="216" rx="216" ry="11" opacity=".28" />
        <Lorry />
      </g>
    </svg>
  );
}
