import { act, renderHook } from "@testing-library/preact";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useHideSlowTrains } from "../useHideSlowTrains";

describe("useHideSlowTrains", () => {
	beforeEach(() => {
		localStorage.clear();
	});

	afterEach(() => {
		vi.restoreAllMocks();
	});

	it("shows slow trains until the reader hides them, and remembers it", () => {
		const { result } = renderHook(() => useHideSlowTrains());
		expect(result.current.hideSlowTrains).toBe(false);

		act(() => result.current.toggleHideSlowTrains());

		expect(result.current.hideSlowTrains).toBe(true);
		expect(localStorage.getItem("hideSlowTrains")).toBe("true");
		const later = renderHook(() => useHideSlowTrains());
		expect(later.result.current.hideSlowTrains).toBe(true);
	});

	it("still works when the browser blocks storage", () => {
		const block = () => {
			throw new Error("blocked");
		};
		vi.spyOn(Storage.prototype, "getItem").mockImplementation(block);
		vi.spyOn(Storage.prototype, "setItem").mockImplementation(block);
		const { result } = renderHook(() => useHideSlowTrains());

		act(() => result.current.toggleHideSlowTrains());

		expect(result.current.hideSlowTrains).toBe(true);
	});
});
