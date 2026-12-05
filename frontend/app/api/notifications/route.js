import { NextResponse } from "next/server";
import { verifySession } from "@/data-access/auth/dal";
import { config } from "@/lib/config";

export async function GET(req) {
  try {
    const session = await verifySession();
    if (!session.isAuth)
      return NextResponse.json(
        { notifications: [], total: 0 },
        { status: 401 },
      );
    const { searchParams } = new URL(req.url);
    const page = searchParams.get("page") || "1";
    const limit = searchParams.get("limit") || "20";
    const res = await fetch(
      `${config.API_BASE_URL}/notifications?page=${page}&limit=${limit}`,
      {
        headers: { Authorization: `Bearer ${session.accessToken}` },
        cache: "no-store",
      },
    );
    const json = await res.json();
    return NextResponse.json(json.data || { notifications: [], total: 0 });
  } catch {
    return NextResponse.json({ notifications: [], total: 0 }, { status: 500 });
  }
}

export async function PATCH(_req) {
  try {
    const session = await verifySession();
    if (!session.isAuth)
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    const res = await fetch(`${config.API_BASE_URL}/notifications/read-all`, {
      method: "PATCH",
      headers: { Authorization: `Bearer ${session.accessToken}` },
    });
    const json = await res.json();
    return NextResponse.json(json);
  } catch {
    return NextResponse.json(
      { error: "Failed to mark all as read" },
      { status: 500 },
    );
  }
}
