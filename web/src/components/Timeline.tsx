import { motion } from "motion/react";
import { clock } from "../lib/job";

export type Lane = { ref: string; colour: string; stops: { ref: string; arrival: string }[] };

const HOUR = 3600_000;

type Props = {
  lanes: Lane[];
  shift: [string, string];
  open?: string | null;
  onOpen?: (ref: string) => void;
};

/** When each truck reaches its stops. The bar runs from its first stop to its last. */
export function Timeline({ lanes, shift, open, onOpen }: Props) {
  const arrivals = lanes.flatMap((lane) => lane.stops.map((stop) => Date.parse(stop.arrival)));
  const from = Math.min(Date.parse(shift[0]), ...arrivals);
  const to = Math.max(Date.parse(shift[1]), ...arrivals);
  const at = (time: number) => ((time - from) / (to - from || 1)) * 100;
  const step = Math.max(1, Math.ceil((to - from) / HOUR / 6)) * HOUR;
  const ticks: number[] = [];
  for (let time = from; time < to - step / 3; time += step) ticks.push(time);

  return (
    <section className="timeline" aria-label="Timeline">
      <div className="lane" aria-hidden="true">
        <span />
        <div className="hours">
          {ticks.map((time) => (
            <span key={time} style={{ left: `${at(time)}%` }}>{clock(new Date(time).toISOString())}</span>
          ))}
        </div>
      </div>
      {lanes.map(({ ref, colour, stops }) => {
        const times = stops.map((stop) => at(Date.parse(stop.arrival)));
        const first = Math.min(...times);
        return (
          <div key={ref} className={`lane ${open && open !== ref ? "dim" : ""}`}>
            {onOpen
              ? <button type="button" className="link" aria-pressed={open === ref} title={ref} onClick={() => onOpen(ref)}>{ref}</button>
              : <strong>{ref}</strong>}
            <div className="track" aria-hidden="true">
              <div className="inset">
                {stops.length > 0 && (
                  <motion.i initial={{ scaleX: 0 }} whileInView={{ scaleX: 1 }} viewport={{ once: true }}
                    transition={{ duration: 0.8, ease: "easeOut" }}
                    style={{ left: `${first}%`, width: `${Math.max(...times) - first}%`, background: colour }} />
                )}
                {stops.map((stop, i) => (
                  <b key={stop.ref} title={`${stop.ref}, ${clock(stop.arrival)}`}
                    style={{ left: `${times[i]}%`, borderColor: colour }} />
                ))}
              </div>
            </div>
          </div>
        );
      })}
    </section>
  );
}
