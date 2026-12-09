// GET /api/v1/properties?q=&county=&city=&zip=&signal=&min=&beds=&leads=1&distressed=1&page=&per=
// Ranked search over every stored parcel. Auth: x-api-key header (CRM_API_KEY) or the CRM login.
import { NextResponse, type NextRequest } from "next/server";
import { readParams, searchProperties } from "@/lib/query";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const r = await searchProperties(readParams((k) => req.nextUrl.searchParams.get(k)));
  return NextResponse.json(r);
}
