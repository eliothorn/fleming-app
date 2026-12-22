import { redirect } from "next/navigation";
import { getServerUser } from "@/lib/auth/session";
import Office from "./Office";
import "./office.css";

export const metadata = { title: "Office dashboard, Stephen Fleming Realty", robots: { index: false } };
export const viewport = { themeColor: "#0D1B33", width: "device-width", initialScale: 1, viewportFit: "cover" };

export default async function OfficePage() {
  const me = await getServerUser();
  if (!me) redirect("/login?next=office");
  if (me.role !== "employee") redirect("/app");
  return <Office me={{ name: me.name && me.name !== me.email ? me.name : "", email: me.email }} />;
}
