// What a request sent, as an object. Anything else (nothing, a bare word, the
// word null) counts as nothing sent, so a route can read fields from it safely.
export async function bodyOf(request) {
  const body = await request.json().catch(() => null);
  return body && typeof body === "object" ? body : {};
}
