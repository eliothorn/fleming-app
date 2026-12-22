import { redirect } from "next/navigation";
import { getServerUser } from "@/lib/auth/session";
import SignIn from "./SignIn";

export default async function OfficeSignIn({ searchParams }) {
  const me = await getServerUser();
  if (me?.role === "employee") redirect("/office");
  const error = typeof searchParams?.error === "string" ? searchParams.error.slice(0, 200) : "";
  return <SignIn error={me ? `${me.email} isn't an office account. Sign in with one that is.` : error} />;
}
