// Where a sign-in link from an email, or Google, brings somebody back to. Those
// come back on a fresh page, so someone who started at the office dashboard is
// remembered in a short cookie. Only one other place exists, so nothing in the
// address is ever followed.
export const NEXT_COOKIE = "fl_next";

export const headForOffice = () => { document.cookie = `${NEXT_COOKIE}=office; path=/; max-age=1800; samesite=lax`; };
export const headForApp = () => { document.cookie = `${NEXT_COOKIE}=; path=/; max-age=0; samesite=lax`; };

export function afterSignIn() {
  const office = document.cookie.split("; ").includes(`${NEXT_COOKIE}=office`);
  headForApp();
  return office ? "/office" : "/app";
}
