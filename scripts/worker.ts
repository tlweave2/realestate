// Background schedule, run as its own container (see docker-compose.yml):
//   every night at 2 AM Pacific: rescore everything (sale dates get closer, so scores change)
//   every Monday at 3 AM Pacific: find targets (src/lib/discover.ts), within the paid caps set in env
import { discover } from "@/lib/discover";
import { rescore } from "@/lib/rescore";

const TZ = "America/Los_Angeles";
const parts = (d: Date) => Object.fromEntries(new Intl.DateTimeFormat("en-US", { timeZone: TZ, weekday: "short", hour: "numeric", hour12: false, minute: "numeric" })
  .formatToParts(d).map((p) => [p.type, p.value]));
let last = "";
let busy = false;

async function tick() {
  const p = parts(new Date());
  const slot = `${p.weekday} ${p.hour}:${p.minute}`;
  if (busy || slot === last) return;
  last = slot;
  try {
    busy = true;
    if (p.weekday === "Mon" && p.hour === "3" && p.minute === "00") await discover((m) => console.log(new Date().toISOString(), m));
    else if (p.hour === "2" && p.minute === "00") console.log(new Date().toISOString(), "rescored", await rescore());
  } catch (e) { console.error(new Date().toISOString(), (e as Error).message); }
  finally { busy = false; }
}

console.log("worker started; nightly rescore 2 AM, weekly target finder Monday 3 AM, Pacific time");
setInterval(tick, 20_000);
