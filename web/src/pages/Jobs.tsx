import { Plus } from "lucide-react";
import { Link } from "react-router";
import { Notice } from "../components/ui";
import { day, duration, km, type JobRow } from "../lib/job";
import { useLoad } from "../lib/useLoad";

const STATUS = { done: "Planned", flagged: "Crosses a restriction", failed: "Failed" };

export function Jobs() {
  const { data, error, reload } = useLoad<JobRow[]>("/jobs");
  return (
    <main className="page">
      <div className="title-row">
        <h1>Jobs</h1>
        <Link className="button" to="/jobs/new"><Plus size={18} aria-hidden="true" /> New job</Link>
      </div>
      {error && (
        <Notice kind="error">
          {error.message} <button className="link" onClick={reload}>Try again</button>
        </Notice>
      )}
      {!data && !error && <p>Loading jobs…</p>}
      {data?.length === 0 && <p>No jobs yet. Start one with a list of stops.</p>}
      {data && data.length > 0 && (
        <div className="scroll">
          <table>
            <thead>
              <tr>
                <th>For</th><th>Created</th><th>Status</th><th className="number">Stops planned</th>
                <th className="number">Distance</th><th className="number">Driving time</th>
              </tr>
            </thead>
            <tbody>
              {data.map((job) => (
                <tr key={job.id}>
                  <th scope="row"><Link to={`/jobs/${job.id}`}>{day(job.shift_start)}</Link></th>
                  <td>{new Date(job.created_at).toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short" })}</td>
                  <td><span className={`chip ${job.status === "done" ? "good" : "bad"}`}>{STATUS[job.status]}</span></td>
                  <td className="number">
                    {job.unassigned ? `${job.stops[0].count - job.unassigned.length} of ${job.stops[0].count}` : "–"}
                  </td>
                  <td className="number">{job.distance_m === null ? "–" : km(job.distance_m)}</td>
                  <td className="number">{job.duration_s === null ? "–" : duration(job.duration_s)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {data?.length === 100 && <p>Showing the latest 100 jobs.</p>}
    </main>
  );
}
