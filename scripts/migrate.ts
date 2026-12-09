// Applies the SQL migrations in ./drizzle. Runs at container start, so a deploy updates the tables.
import postgres from "postgres";
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";

const sql = postgres(process.env.DATABASE_URL!, { max: 1 });
await migrate(drizzle(sql), { migrationsFolder: "./drizzle" });
console.log("database up to date");
await sql.end();
