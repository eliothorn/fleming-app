import { NextResponse } from "next/server";
import { getServerUser } from "../auth/session.js";

// The dashboard carries everyone's contact details and rent: office staff only.
export async function officeStaff(request) {
  const me = await getServerUser(request);
  if (!me) return { refuse: NextResponse.json({ error: "Please sign in again." }, { status: 401 }) };
  if (me.role !== "employee") return { refuse: NextResponse.json({ error: "Employees only." }, { status: 403 }) };
  return { me };
}

export const KINDS = ["renewal", "repair", "moveout", "contractor", "rent", "newtenant", "owner"];
