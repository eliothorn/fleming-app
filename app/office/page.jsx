import { redirect } from "next/navigation";
import { getServerUser } from "@/lib/auth/session";
import Office from "./Office";

export default async function OfficePage() {
  const me = await getServerUser();
  if (me?.role !== "employee") redirect("/office/sign-in");
  return <Office me={{ name: me.name && me.name !== me.email ? me.name : "", email: me.email }} />;
}
