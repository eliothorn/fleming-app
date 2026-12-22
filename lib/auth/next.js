// Where to go after signing in, for someone who started at /office. A short
// cookie, because the sign-in link in the email comes back on a fresh page.
// Only one other place exists, so nothing in the address is ever followed.
export const NEXT_COOKIE = "fl_next";

export function rememberNext() {
  if (new URLSearchParams(window.location.search).get("next") === "office") {
    document.cookie = `${NEXT_COOKIE}=office; path=/; max-age=1800; samesite=lax`;
  }
}

export function afterSignIn() {
  const office = document.cookie.split("; ").includes(`${NEXT_COOKIE}=office`);
  document.cookie = `${NEXT_COOKIE}=; path=/; max-age=0; samesite=lax`;
  return office ? "/office" : "/app";
}
