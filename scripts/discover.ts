// Finds targets with every source the settings allow. See src/lib/discover.ts.
//   npm run discover
import { discover } from "@/lib/discover";
import { sql } from "@/db";

await discover();
await sql.end();
