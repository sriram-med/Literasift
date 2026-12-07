import { readFileSync } from "node:fs";
import { MANAGER, makeEnv } from "./helpers.mjs";
const text = readFileSync("/root/.claude/uploads/c16e0d7d-3406-5934-b74c-eb48327a969d/39968506-Whats_new_for_Calcium_in_PubMed.eml", "utf8");
for (const name of ["Acme", "USV"]) {
  const t = await makeEnv({ profiles: [{ email: MANAGER, name: "B", role: "manager", active: true }], clients: [{ id: "c1", name }],
    watches: [{ portfolio: "C", molecule: "Calcium", query: "calcium", client: "c1" }, { portfolio: "C", molecule: "calcium chloride", query: "x", client: "c1" }, { portfolio: "C", molecule: "Magnesium Sulfate", query: "x", client: "c1" }] });
  const t0 = Date.now(); const r = await t.call(MANAGER, "/api/alert-emails", { client: "c1", files: [{ name: "c.eml", text }] });
  console.log(name, Date.now() - t0, "ms", r.status, JSON.stringify(r.body).slice(0, 300));
}
