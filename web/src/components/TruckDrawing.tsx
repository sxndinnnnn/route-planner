const SCALE = 9; // pixels per metre

/** A side view with the truck's real height and length. */
export function TruckDrawing({ height, length }: { height: number; length: number }) {
  const h = height * SCALE;
  const w = length * SCALE;
  const wheel = Math.min(0.5 * SCALE, h / 5);
  const cab = Math.min(2.2 * SCALE, w * 0.36);
  const roof = h * 0.28;
  const floor = h - wheel;
  const axles = [cab * 0.55, w - 1.1 * SCALE];
  if (length > 8.2) axles.push(w - 2.4 * SCALE);
  if (length > 11) axles.push(w - 3.7 * SCALE, cab + 1.1 * SCALE);
  return (
    <svg className="truck-drawing" width={w + 4} height={h + 3} viewBox={`-2 0 ${w + 4} ${h + 3}`} aria-hidden="true">
      <rect x={cab + 3} y="1" width={Math.max(0, w - cab - 3)} height={Math.max(0, floor - wheel * 0.5)} rx="2" fill="var(--cargo)" />
      <path d={`M0 ${floor}V${h * 0.62}L${cab * 0.22} ${roof}H${cab}V${floor}Z`} fill="var(--accent)" />
      <path d={`M${cab * 0.18} ${h * 0.58}L${cab * 0.34} ${roof + 2}H${cab * 0.74}V${h * 0.58}Z`} fill="var(--surface)" />
      <rect y={floor - wheel * 0.4} width={w} height={wheel * 0.6} fill="var(--ink)" />
      {axles.map((x) => (
        <g key={x}>
          <circle cx={x} cy={floor + 1} r={wheel} fill="var(--ink)" />
          <circle cx={x} cy={floor + 1} r={wheel * 0.4} fill="var(--surface)" />
        </g>
      ))}
    </svg>
  );
}
