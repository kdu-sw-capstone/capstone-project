import { act, waitFor } from "@testing-library/react";
import { vi } from "vitest";

export function mockAccessPagination() {
  let reveal: (() => void) | undefined;

  vi.stubGlobal("IntersectionObserver", class {
    constructor(callback: IntersectionObserverCallback) {
      reveal = () => callback([{ isIntersecting: true } as IntersectionObserverEntry], this as unknown as IntersectionObserver);
    }
    observe() {}
    disconnect() { reveal = undefined; }
  });

  return async () => {
    await waitFor(() => {
      if (!reveal) throw new Error("Access record pagination is not ready");
    });
    act(() => reveal?.());
  };
}
