import { NextResponse } from "next/server";
import { verifySession } from "@/data-access/auth/dal";
import { config } from "@/lib/config";

export async function PATCH(_req, { params }) {
  try {
    const session = await verifySession();
    if (!session.isAuth)
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    const { id } = await params;
    const res = await fetch(`${config.API_BASE_URL}/notifications/${id}/read`, {
      method: "PATCH",
      headers: { Authorization: `Bearer ${session.accessToken}` },
    });
    const json = await res.json();
    return NextResponse.json(json);
  } catch {
    return NextResponse.json(
      { error: "Failed to mark notification as read" },
      { status: 500 },
    );
  }
}

export async function DELETE(_req, { params }) {
  try {
    const session = await verifySession();
    if (!session.isAuth)
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    const { id } = await params;
    const res = await fetch(`${config.API_BASE_URL}/notifications/${id}`, {
      method: "DELETE",
      headers: { Authorization: `Bearer ${session.accessToken}` },
    });
    const json = await res.json();
    return NextResponse.json(json);
  } catch {
    return NextResponse.json(
      { error: "Failed to delete notification" },
      { status: 500 },
    );
  }
}
