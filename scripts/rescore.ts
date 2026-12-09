import { rescore } from "@/lib/rescore";
import { sql } from "@/db";

console.log("scored", await rescore());
await sql.end();
