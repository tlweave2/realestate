import { NextResponse } from "next/server";
import { sql } from "@/db";

export const dynamic = "force-dynamic";

export async function GET() {
  const [r] = await sql<{ n: number }[]>`select count(*)::int as n from properties`;
  return NextResponse.json({ ok: true, properties: r.n });
}
