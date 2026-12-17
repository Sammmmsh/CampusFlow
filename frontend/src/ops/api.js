let csrf = "";
export async function api(path, { method = "GET", body, key } = {}) {
  const controller = new AbortController();
  const timeout = setTimeout(
    () => controller.abort(),
    path === "/session" || path.startsWith("/auth/") ? 90000 : 20000,
  );
  try {
    const response = await fetch(`/api/ops${path}`, {
      method,
      credentials: "same-origin",
      signal: controller.signal,
      headers: {
        "Content-Type": "application/json",
        "X-CampusFlow": "1",
        ...(csrf ? { "X-CSRF-Token": csrf } : {}),
        ...(key ? { "Idempotency-Key": key } : {}),
      },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    });
    const data = await response.json().catch((error) => {
      // A timeout can occur after headers arrive, while the body is streaming.
      if (error.name === "AbortError") throw error;
      return null;
    });
    if (!response.ok) {
      const error = new Error(
        typeof data?.message === "string" && data.message
          ? data.message
          : "The operations service is unavailable. Please try again.",
      );
      error.status = response.status;
      throw error;
    }
    // Every operations endpoint returns a JSON object. Never turn an unreadable
    // successful response into a saved booking; keep the form open for a retry.
    if (!data || typeof data !== "object" || Array.isArray(data)) {
      throw new Error(
        "The service response could not be read. Your changes may already be saved; retry safely.",
      );
    }
    if (data.csrf) csrf = data.csrf;
    return data;
  } catch (error) {
    if (error.name === "AbortError")
      throw new Error(
        "The service is taking longer than expected. Your changes may already be saved; retry safely.",
      );
    throw error;
  } finally {
    clearTimeout(timeout);
  }
}
let sessionPromise;
export function accountPreference(enabled) {
  try {
    localStorage.setItem("cf-account", enabled ? "1" : "0");
  } catch (_) {}
}
function expectsAccount() {
  try {
    return localStorage.getItem("cf-account") === "1";
  } catch (_) {
    return false;
  }
}
export function ensureSession() {
  if (!sessionPromise)
    sessionPromise = api("/session")
      .catch((error) => {
        if (error.status === 401 && !expectsAccount())
          return api("/session", { method: "POST", body: { role: "student" } });
        throw error;
      })
      .finally(() => {
        sessionPromise = undefined;
      });
  return sessionPromise;
}
