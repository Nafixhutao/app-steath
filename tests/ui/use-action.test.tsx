// @vitest-environment jsdom
import { act, cleanup, renderHook, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ToastProvider } from "@/components/toast-context";
import { useAction } from "@/components/use-action";

afterEach(cleanup);

type Deferred<T> = {
  promise: Promise<T>;
  resolve: (value: T) => void;
  reject: (error: unknown) => void;
};

function deferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

describe("useAction", () => {
  it("owns the pending key, toast, refresh, and success hook for one mutation", async () => {
    const work = deferred<string>();
    const refresh = vi.fn();
    const onSuccess = vi.fn();

    const { result } = renderHook(() => useAction(), { wrapper: ToastProvider });

    let outcome: unknown;
    act(() => {
      void result.current
        .run(() => work.promise, {
          key: "save",
          success: { title: "Tersimpan", description: "Perubahan disimpan." },
          refresh,
          onSuccess,
        })
        .then((value) => {
          outcome = value;
        });
    });

    expect(result.current.pending).toBe("save");
    expect(result.current.busy).toBe(true);

    await act(async () => {
      work.resolve("created");
    });

    expect(outcome).toEqual({ ok: true, data: "created" });
    expect(result.current.pending).toBeNull();
    expect(result.current.busy).toBe(false);
    expect(result.current.error).toBe("");
    expect(refresh).toHaveBeenCalledTimes(1);
    expect(onSuccess).toHaveBeenCalledWith("created");
    expect(screen.getByText("Tersimpan")).toBeTruthy();
  });

  it("turns a failure into the one error slot and still clears pending", async () => {
    const onError = vi.fn();
    const onSuccess = vi.fn();

    const { result } = renderHook(() => useAction(), { wrapper: ToastProvider });

    await act(async () => {
      const outcome = await result.current.run(
        () => Promise.reject(new Error("Quota reached: 5 Services.")),
        { key: "create", onError, onSuccess },
      );
      expect(outcome).toEqual({ ok: false, error: "Quota reached: 5 Services." });
    });

    expect(result.current.pending).toBeNull();
    expect(result.current.error).toBe("Quota reached: 5 Services.");
    expect(onError).toHaveBeenCalledWith("Quota reached: 5 Services.");
    expect(onSuccess).not.toHaveBeenCalled();

    act(() => result.current.clearError());
    expect(result.current.error).toBe("");
  });

  it("does not let a slow action clear a newer action's pending key", async () => {
    const first = deferred<void>();
    const second = deferred<void>();

    const { result } = renderHook(() => useAction());

    act(() => {
      void result.current.run(() => first.promise, { key: "row-1" });
    });
    act(() => {
      void result.current.run(() => second.promise, { key: "row-2" });
    });

    expect(result.current.pending).toBe("row-2");

    await act(async () => {
      first.resolve();
    });

    // The first finally must keep row-2 pending, because it is still running.
    expect(result.current.pending).toBe("row-2");

    await act(async () => {
      second.resolve();
    });

    expect(result.current.pending).toBeNull();
  });
});
