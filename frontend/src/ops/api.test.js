let api, ensureSession;
const originalFetch = global.fetch;

function response(status, data) {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: jest.fn().mockResolvedValue(data),
  };
}

function unreadable(status, error = new SyntaxError("Unexpected token <")) {
  return {
    ...response(status),
    json: jest.fn().mockRejectedValue(error),
  };
}

beforeEach(() => {
  jest.resetModules();
  jest.useFakeTimers();
  localStorage.clear();
  global.fetch = jest.fn();
  ({ api, ensureSession } = require("./api"));
});

afterEach(() => {
  expect(jest.getTimerCount()).toBe(0);
  jest.useRealTimers();
  global.fetch = originalFetch;
});

test("returns JSON data and sends the session CSRF token on writes", async () => {
  fetch.mockResolvedValueOnce(response(200, { csrf: "session-csrf" }));
  await api("/session");
  fetch.mockResolvedValueOnce(response(201, { id: "booking-1" }));
  const body = { title: "Robotics club" };
  await expect(
    api("/requests", { method: "POST", body, key: "booking-key" }),
  ).resolves.toEqual({ id: "booking-1" });
  expect(fetch).toHaveBeenLastCalledWith(
    "/api/ops/requests",
    expect.objectContaining({
      method: "POST",
      credentials: "same-origin",
      headers: expect.objectContaining({
        "X-CSRF-Token": "session-csrf",
        "Idempotency-Key": "booking-key",
      }),
      body: JSON.stringify(body),
    }),
  );
});

test("does not report a booking as saved when a 2xx body is unreadable", async () => {
  fetch.mockResolvedValueOnce(unreadable(201));
  await expect(
    api("/requests", { method: "POST", body: {}, key: "booking-key" }),
  ).rejects.toThrow(/could not be read.*may already be saved/i);
  expect(fetch).toHaveBeenCalledTimes(1);
});

test.each([null, [], "proxy response", 42])(
  "rejects a successful response that is not a JSON object: %p",
  async (data) => {
    fetch.mockResolvedValueOnce(response(200, data));
    await expect(api("/dashboard")).rejects.toThrow(/could not be read/i);
  },
);

test("preserves timeout errors while reading the response body", async () => {
  const error = new Error("Body read aborted");
  error.name = "AbortError";
  fetch.mockResolvedValueOnce(unreadable(200, error));
  await expect(api("/dashboard")).rejects.toThrow(/taking longer than expected/i);
});

test("preserves an HTTP error's status and useful server message", async () => {
  fetch.mockResolvedValueOnce(response(409, { message: "Equipment is reserved." }));
  await expect(api("/requests", { method: "POST" })).rejects.toMatchObject({
    status: 409,
    message: "Equipment is reserved.",
  });
});

test("an unreadable 401 still allows a new demo session", async () => {
  fetch
    .mockResolvedValueOnce(unreadable(401))
    .mockResolvedValueOnce(response(200, { csrf: "demo-csrf", role: "student" }));
  await expect(ensureSession()).resolves.toMatchObject({ role: "student" });
  expect(fetch).toHaveBeenLastCalledWith(
    "/api/ops/session",
    expect.objectContaining({ method: "POST" }),
  );
});

test("a null HTTP error body retains the status and fallback message", async () => {
  fetch.mockResolvedValueOnce(response(503, null));
  await expect(api("/dashboard")).rejects.toMatchObject({
    status: 503,
    message: "The operations service is unavailable. Please try again.",
  });
});

test("a manual retry keeps the submission key after an unreadable response", async () => {
  const options = {
    method: "POST",
    body: { title: "Robotics club" },
    key: "same-booking-key",
  };
  fetch.mockResolvedValueOnce(unreadable(201));
  await expect(api("/requests", options)).rejects.toThrow();
  fetch.mockResolvedValueOnce(response(201, { id: "original-booking" }));
  await expect(api("/requests", options)).resolves.toEqual({
    id: "original-booking",
  });
  expect(fetch).toHaveBeenCalledTimes(2);
  for (const [, request] of fetch.mock.calls) {
    expect(request.headers["Idempotency-Key"]).toBe(options.key);
    expect(request.body).toBe(JSON.stringify(options.body));
  }
});
