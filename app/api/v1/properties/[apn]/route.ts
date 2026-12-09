// GET /api/v1/properties/:apn?county=Monterey
// One parcel with its score, reasons, distress signals and owners. If it isn't stored yet and the
// county feed is on, it is looked up live from the county's public map service, saved and scored.
import { NextResponse, type NextRequest } from "next/server";
import { findOrFetch } from "@/lib/query";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest, { params }: { params: Promise<{ apn: string }> }) {
  const { apn } = await params;
  const county = req.nextUrl.searchParams.get("county") ?? "Monterey";
  try {
    const { detail, fetched } = await findOrFetch(apn, county);
    if (!detail) return NextResponse.json({ error: fetched ? "Not a home within the unit cap, or no such parcel" : "Not found" }, { status: 404 });
    return NextResponse.json(detail);
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message }, { status: 400 });
  }
}
