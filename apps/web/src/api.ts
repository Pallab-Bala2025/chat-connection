let csrf = "";
let bootstrap: Promise<void> | undefined;
export async function bootstrapCsrf() {
  bootstrap ??= (async () => {
    const res = await fetch("/api/auth/csrf", { credentials: "include" });
    if (!res.ok) throw new Error("Unable to connect to Chat Connection");
    csrf = (await res.json()).csrf;
  })().finally(() => {
    bootstrap = undefined;
  });
  return bootstrap;
}
export async function api<T = any>(
  path: string,
  method = "GET",
  body?: unknown,
): Promise<T> {
  // Another tab may have authenticated since this module last read its token.
  if (method !== "GET") await bootstrapCsrf();
  const res = await fetch(`/api${path}`, {
    method,
    credentials: "include",
    headers: { "Content-Type": "application/json", "X-CSRF-Token": csrf },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const value = res.status === 204 ? {} : await res.json();
  if (!res.ok) throw new Error(value.error ?? "Request failed");
  if (value.csrf) csrf = value.csrf;
  return value;
}
export const getCsrf = () => csrf;
