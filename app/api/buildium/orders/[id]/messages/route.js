// The conversation on one work order.
//
// Buildium keeps the back-and-forth in the task's history rather than in a
// separate inbox, which is the right model: a message about a leak belongs to
// the leak, not to a general thread.
//
// Access is checked against the SAME scoped list the app shows, so a resident
// can only read the thread of a request that is genuinely theirs, and a vendor
// only one assigned to them. Fetching history for an arbitrary id would
// otherwise expose other residents' correspondence.
import { NextResponse } from "next/server";
import { getServerUser } from "@/lib/auth/session";
import { buildium } from "@/lib/buildium";
import { isBuildiumLive } from "@/lib/env";
import { ownerScope, inScope } from "@/lib/ownerScope";

export const maxDuration = 60;
export const dynamic = "force-dynamic";

export async function GET(request, { params }) {
  const me = await getServerUser(request);
  if (!me) return NextResponse.json({ error: "Not authenticated" }, { status: 401 });

  const orderId = String(params.id || "");
  if (!orderId) return NextResponse.json({ error: "No work order given." }, { status: 400 });

  const b = buildium(me);
  const staff = me.role === "employee";
  const owner = me.role === "owner";
  const seesVendors = staff || owner || me.role === "vendor";

  try {
    // Re-derive what this person is allowed to see, rather than trusting the id.
    // The same rules as the bootstrap route.
    const own = await ownerScope(me);
    const myVendor = me.role === "vendor" ? me.entity?.vendorId : null;
    const scope = {
      ...(own ? { propertyIds: [...own.ids] } : {}),
      ...(myVendor != null ? { vendorId: myVendor } : {}),
      ...(me.role === "resident" && me.entity?.tenantId != null ? { residentId: me.entity.tenantId } : {}),
      withVendors: seesVendors,
    };
    const all = await b.listOrders(scope);

    let visible = all;
    if (me.role === "vendor") visible = myVendor == null ? [] : all.filter((o) => o.vendorId === myVendor);
    else if (own) visible = all.filter((o) => inScope(own, o.propertyId));
    else if (me.role === "resident") {
      const myId = me.entity?.tenantId;
      // The name is whatever somebody typed at signup, so it only counts for the
      // made-up records, which carry no id.
      const myName = isBuildiumLive() && !me.demo ? null : me.entity?.name;
      visible = all.filter((o) =>
        myId != null && o.residentId != null ? o.residentId === myId : Boolean(myName) && o.residentName === myName
      );
    } else if (!staff && !owner) visible = [];

    if (!visible.some((o) => String(o.id) === orderId)) {
      return NextResponse.json({ error: "Not permitted." }, { status: 403 });
    }

    return NextResponse.json({ messages: (await b.orderMessages(orderId)) || [] });
  } catch (e) {
    return NextResponse.json({ error: e?.message || "Could not load the conversation." }, { status: 502 });
  }
}
