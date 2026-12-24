import { motion } from "motion/react";
import { Link } from "react-router";
import { Logo, ThemeSwitch } from "../components/ui";
import { Scene } from "../components/Scene";
import { Timeline, type Lane } from "../components/Timeline";

const STEPS = [
  { title: "Block the roads you know are bad",
    text: "Draw a road, an area or a circle, and choose which truck types it applies to." },
  { title: "Upload your stops", text: "A CSV or JSON file with places, loads and time windows." },
  { title: "Compare two plans",
    text: "See the plan that respects every restriction beside the one that ignores them." },
];

// From a real run of the planner on 25 made-up stops around Colombo.
const DAY = "2026-12-28T";
const lane = (ref: string, colour: string, times: string): Lane => ({
  ref, colour, stops: times.split(" ").map((time, i) => ({ ref: `Stop ${i + 1}`, arrival: `${DAY}${time}:00+05:30` })),
});
const SAMPLE = [
  lane("Truck 1", "var(--sample1)", "08:42 09:00"),
  lane("Truck 2", "var(--sample2)", "11:37 12:01 12:22 12:37 13:00 13:24"),
  lane("Truck 5", "var(--sample3)",
    "08:10 08:42 09:08 09:27 09:44 10:07 10:33 10:52 11:14 11:35 12:05 12:39 12:56 13:19 13:35 13:52 14:06"),
];

const arrive = { initial: { opacity: 0, y: 24 }, transition: { duration: 0.7, ease: "easeOut" } } as const;
const onScroll = { ...arrive, whileInView: { opacity: 1, y: 0 }, viewport: { once: true, amount: 0.3 } } as const;

export function Landing() {
  return (
    <div className="landing">
      <div className="hero">
        <Scene lorryAt={760} />
        <header>
          <Logo />
          <ThemeSwitch />
        </header>
        <motion.div className="pitch" {...arrive} animate={{ opacity: 1, y: 0 }}>
          <h1>Every lorry on a road it can use</h1>
          <p>
            Route Planner keeps your trucks off weak bridges, low underpasses and banned roads across
            Sri Lanka, and plans the day around them.
          </p>
          <Link className="button" to="/login">Sign in</Link>
        </motion.div>
      </div>
      <main>
        <section className="steps" aria-label="How it works">
          {STEPS.map(({ title, text }, i) => (
            <motion.div key={title} {...onScroll} transition={{ ...arrive.transition, delay: i * 0.12 }}>
              <h2>{title}</h2>
              <p>{text}</p>
            </motion.div>
          ))}
        </section>
        <motion.section className="proof" aria-label="An example" {...onScroll}>
          <div>
            <h2>No crossings, for 1.3 km more</h2>
            <p>
              A test job with 25 stops around Colombo. Ignoring the restrictions would have crossed them
              twice. Five trucks were available and three were enough.
            </p>
          </div>
          <Timeline lanes={SAMPLE} shift={[`${DAY}08:00:00+05:30`, `${DAY}18:00:00+05:30`]} />
        </motion.section>
      </main>
      <footer>
        <strong>Route Planner</strong>
        <span>Road data © <a href="https://www.openstreetmap.org/copyright">OpenStreetMap contributors</a></span>
      </footer>
    </div>
  );
}
