import { NextResponse } from "next/server";
import { verifySession } from "@/data-access/auth/dal";
import { config } from "@/lib/config";

export async function GET() {
  try {
    const session = await verifySession();
    if (!session.isAuth) return NextResponse.json({ count: 0 });
    const res = await fetch(
      `${config.API_BASE_URL}/notifications/unread-count`,
      {
        headers: { Authorization: `Bearer ${session.accessToken}` },
        cache: "no-store",
      },
    );
    const json = await res.json();
    return NextResponse.json({ count: json.data?.count ?? 0 });
  } catch {
    return NextResponse.json({ count: 0 });
  }
}
