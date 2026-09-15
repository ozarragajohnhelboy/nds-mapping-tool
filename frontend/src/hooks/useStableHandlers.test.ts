import { describe, expect, it, vi } from "vitest";
import { renderHook } from "@testing-library/react";
import { useStableHandlers } from "./useStableHandlers";

type Pick = (id: string) => void;

describe("useStableHandlers", () => {
  it("hands back the one object, and the one wrapper, across renders with fresh callbacks", () => {
    const { result, rerender } = renderHook((props: { onPick: Pick }) => useStableHandlers(props), {
      initialProps: { onPick: () => {} },
    });
    const first = result.current;

    rerender({ onPick: () => {} });

    expect(result.current).toBe(first);
    expect(result.current.onPick).toBe(first.onPick);
  });

  it("runs whichever callback was passed last, not the one the wrapper was built over", () => {
    const before = vi.fn<Pick>();
    const after = vi.fn<Pick>();
    const { result, rerender } = renderHook((props: { onPick: Pick }) => useStableHandlers(props), {
      initialProps: { onPick: before },
    });
    const { onPick } = result.current;

    rerender({ onPick: after });
    onPick("pin-3");

    expect(before).not.toHaveBeenCalled();
    expect(after).toHaveBeenCalledWith("pin-3");
  });

  it("gives null for a callback that was left out, and rebuilds only when that changes", () => {
    type Props = { onToggle: Pick; onPick: Pick | undefined };
    const initialProps: Props = { onToggle: () => {}, onPick: undefined };
    const { result, rerender } = renderHook((props: Props) => useStableHandlers(props), {
      initialProps,
    });
    const absent = result.current;
    expect(absent.onPick).toBeNull();
    expect(absent.onToggle).toEqual(expect.any(Function));

    rerender({ onToggle: () => {}, onPick: vi.fn() });
    const present = result.current;
    expect(present).not.toBe(absent);
    expect(present.onPick).toEqual(expect.any(Function));

    rerender({ onToggle: () => {}, onPick: vi.fn() });
    expect(result.current).toBe(present);

    rerender({ onToggle: () => {}, onPick: undefined });
    expect(result.current).not.toBe(present);
    expect(result.current.onPick).toBeNull();
  });
});
