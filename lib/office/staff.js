import { NextResponse } from "next/server";
import { getServerUser } from "../auth/session.js";

export const KINDS = ["renewal", "repair", "contractor", "owner"];

// Every dashboard route goes through here. The dashboard carries everyone's
// contact details and rent, so it is office staff only. An error written for a
// person (it has a status) reaches them; anything else is logged, not shown.
export const forStaff = (fn) => async (request) => {
  const reply = (body, status = 200) => NextResponse.json(body, { status, headers: { "Cache-Control": "no-store" } });
  const me = await getServerUser(request);
  if (!me) return reply({ error: "Please sign in again." }, 401);
  if (me.role !== "employee") return reply({ error: "Employees only." }, 403);
  try {
    const input = request.method === "GET" ? Object.fromEntries(new URL(request.url).searchParams) : await request.json().catch(() => ({}));
    return reply(await fn(me, input && typeof input === "object" ? input : {}));
  } catch (e) {
    if (e?.status && e.status < 500 && e.name !== "APIError" && !("requestID" in e)) return reply({ error: e.message }, e.status);
    console.error("[office]", new URL(request.url).pathname, e?.message || e);
    return reply({ error: e?.show || "Something went wrong. Try again in a minute." }, 502);
  }
};
export const refuse = (message, status = 400) => Object.assign(new Error(message), { status });
