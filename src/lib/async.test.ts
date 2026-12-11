import { describe, expect, it, vi } from "vitest";
import { TimeoutError, withRetry, withRetryTimeout, withTimeout } from "./async";

describe("withTimeout", () => {
  it("resolves an operation that finishes in time", async () => {
    await expect(withTimeout(Promise.resolve(42), 1_000)).resolves.toBe(42);
  });

  it("rejects with TimeoutError when the operation is too slow", async () => {
    const slow = new Promise<number>((resolve) => setTimeout(() => resolve(1), 50));
    await expect(withTimeout(slow, 5)).rejects.toBeInstanceOf(TimeoutError);
  });

  it("skips the timer when the timeout is not positive", async () => {
    await expect(withTimeout(Promise.resolve("ok"), 0)).resolves.toBe("ok");
  });
});

describe("withRetry", () => {
  it("retries transient failures until success", async () => {
    const operation = vi.fn()
      .mockRejectedValueOnce(new Error("first"))
      .mockRejectedValueOnce(new Error("second"))
      .mockResolvedValue("done");
    const sleep = vi.fn().mockResolvedValue(undefined);

    await expect(withRetry(operation, { attempts: 3, sleep })).resolves.toBe("done");
    expect(operation).toHaveBeenCalledTimes(3);
    expect(sleep).toHaveBeenCalledTimes(2);
  });

  it("throws the last error once attempts run out", async () => {
    const operation = vi.fn().mockRejectedValue(new Error("always"));
    const sleep = vi.fn().mockResolvedValue(undefined);

    await expect(withRetry(operation, { attempts: 2, sleep })).rejects.toThrow("always");
    expect(operation).toHaveBeenCalledTimes(2);
  });

  it("stops early when shouldRetry returns false", async () => {
    const operation = vi.fn().mockRejectedValue(new Error("fatal"));
    const sleep = vi.fn().mockResolvedValue(undefined);

    await expect(
      withRetry(operation, { attempts: 5, sleep, shouldRetry: () => false }),
    ).rejects.toThrow("fatal");
    expect(operation).toHaveBeenCalledTimes(1);
    expect(sleep).not.toHaveBeenCalled();
  });

  it("reports each retry through onRetry with exponential delays", async () => {
    const operation = vi.fn()
      .mockRejectedValueOnce(new Error("boom"))
      .mockResolvedValue("ok");
    const onRetry = vi.fn();
    const sleep = vi.fn().mockResolvedValue(undefined);

    await withRetry(operation, { attempts: 2, delayMs: 100, factor: 2, sleep, onRetry });
    expect(onRetry).toHaveBeenCalledWith(expect.any(Error), 1, 100);
  });
});

describe("withRetryTimeout", () => {
  it("applies a timeout per attempt", async () => {
    const operation = vi.fn().mockResolvedValue("ok");
    await expect(withRetryTimeout(operation, 1_000, { attempts: 2 })).resolves.toBe("ok");
    expect(operation).toHaveBeenCalledTimes(1);
  });

  it("retries timed-out attempts", async () => {
    let calls = 0;
    const operation = vi.fn(async () => {
      calls += 1;
      if (calls === 1) await new Promise((resolve) => setTimeout(resolve, 40));
      return "recovered";
    });

    await expect(
      withRetryTimeout(operation, 10, { attempts: 2, sleep: async () => {} }),
    ).resolves.toBe("recovered");
    expect(operation).toHaveBeenCalledTimes(2);
  });
});
