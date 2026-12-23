import { Card } from "../components";
import type { Me } from "../lib/api";

export function Home({ me }: { me: Me }) {
  return (
    <Card title="You're signed in">
      <p>
        {me.role === "admin"
          ? "You're an admin: you'll manage restrictions, truck types and jobs here."
          : "You're a planner: you'll see restrictions and truck types here, and run jobs."}
      </p>
      <p>The map and restrictions come in the next phase.</p>
    </Card>
  );
}
