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
  // Use the real pg client deadline without a network: the first client never becomes
  // ready for BEGIN, while the second can complete the read-only transaction.
  const stalledClient = Object.assign(new Client(), { release: vi.fn() });
  const healthyClient = Object.assign(new Client(), {
    release: vi.fn(),
    query: vi.fn(async () => ({ rows: [{ value: { defaultLocale: "cn" } }] })),
  });
  const checkout = vi.spyOn(db.$client, "connect")
    .mockImplementationOnce(async () => stalledClient)
    .mockImplementationOnce(async () => healthyClient);
  const errors = vi.spyOn(console, "error").mockImplementation(() => {});

  vi.useFakeTimers();
  try {
    const request = currentDefaultLocale();
    await vi.advanceTimersByTimeAsync(200);
    expect(await request).toBe("en");
    expect(await currentDefaultLocale()).toBe("en");
    expect(checkout).toHaveBeenCalledTimes(1);
    expect(stalledClient.release).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(2_300);
    expect(stalledClient.release).toHaveBeenCalledExactlyOnceWith(true);
    expect(errors).toHaveBeenCalledWith(expect.any(String), expect.objectContaining({ message: "Query read timeout" }));
    expect(await currentDefaultLocale()).toBe("cn");
    expect(await currentDefaultLocale()).toBe("cn");
    expect(checkout).toHaveBeenCalledTimes(2);
  } finally {
    vi.useRealTimers();
    checkout.mockRestore();
    errors.mockRestore();
  }
});
