import { Client } from "pg";
import { expect, it, vi } from "vitest";

import { db } from "@ostiary/core/db/index";
import { currentDefaultLocale } from "@ostiary/core/lib/default-locale";

vi.mock("@ostiary/core/db/index", async () => {
  const { Pool } = await import("pg");
  const { drizzle } = await import("drizzle-orm/node-postgres");
  return { db: drizzle(new Pool()) };
});

it("discards a stalled default-locale query and reads the new value on the next request", async () => {
  // Use pg's real Pool.query and Client.query timeout path, but no network: the first
  // client never becomes ready to receive a query, and the second answers immediately.
  const stalledClient = Object.assign(new Client(), { release: vi.fn() });
  const healthyClient = Object.assign(new Client(), {
    release: vi.fn(),
    query: vi.fn((_config, _values, done) => done(undefined, { rows: [{ value: { defaultLocale: "cn" } }] })),
  });
  const checkout = vi.spyOn(db.$client, "connect")
    .mockImplementationOnce((done) => done(undefined, stalledClient, stalledClient.release))
    .mockImplementationOnce((done) => done(undefined, healthyClient, healthyClient.release));
  const errors = vi.spyOn(console, "error").mockImplementation(() => {});

  vi.useFakeTimers();
  try {
    const request = currentDefaultLocale();
    await vi.advanceTimersByTimeAsync(200);
    expect(await request).toBe("en");
    expect(await currentDefaultLocale()).toBe("en");
    expect(checkout).toHaveBeenCalledTimes(1);
    expect(stalledClient.release).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(1_800);
    expect(stalledClient.release).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ message: "Query read timeout" }));
    expect(await currentDefaultLocale()).toBe("cn");
    expect(await currentDefaultLocale()).toBe("cn");
    expect(checkout).toHaveBeenCalledTimes(2);
  } finally {
    vi.useRealTimers();
    checkout.mockRestore();
    errors.mockRestore();
  }
});
