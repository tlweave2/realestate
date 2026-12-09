import postgres from "postgres";
import { drizzle } from "drizzle-orm/postgres-js";
import * as schema from "./schema";

const g = globalThis as unknown as { sql?: ReturnType<typeof postgres> };
export const sql = g.sql ?? postgres(process.env.DATABASE_URL!, { max: 5 });
if (process.env.NODE_ENV !== "production") g.sql = sql;
export const db = drizzle(sql, { schema });
export { schema };
