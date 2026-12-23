import { act, renderHook } from "@testing-library/preact";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useDepartureFade } from "../useDepartureFade";

const setup = () => {
	const onDepart = vi.fn();
	const onReappear = vi.fn();
	const { result, rerender } = renderHook(
		({ departed }) => useDepartureFade({ departed, onDepart, onReappear }),
		{ initialProps: { departed: false } },
	);
	const advance = (ms: number) => {
		act(() => {
			vi.advanceTimersByTime(ms);
		});
	};
	return { onDepart, onReappear, result, rerender, advance };
};

describe("useDepartureFade", () => {
	beforeEach(() => {
		vi.useFakeTimers();
	});

	afterEach(() => {
		vi.useRealTimers();
	});

	it("starts fading 2000 ms after departing", () => {
		const { result, rerender, advance } = setup();

		rerender({ departed: true });
		advance(1999);
		expect(result.current.hasDeparted).toBe(true);
		expect(result.current.isFading).toBe(false);

		// The fade begins on the animation frame after the delay
		advance(1 + 16);
		expect(result.current.isFading).toBe(true);
	});

	it("calls onDepart after 3200 ms when no transitionend comes", () => {
		const { onDepart, rerender, advance } = setup();

		rerender({ departed: true });
		advance(3199);
		expect(onDepart).not.toHaveBeenCalled();

		advance(1);
		expect(onDepart).toHaveBeenCalledTimes(1);
	});

	it("calls onReappear and stops fading when departed turns false", () => {
		const { onDepart, onReappear, result, rerender, advance } = setup();

		rerender({ departed: true });
		advance(2100);
		expect(result.current.isFading).toBe(true);

		rerender({ departed: false });
		advance(5000);

		expect(onReappear).toHaveBeenCalledTimes(1);
		expect(result.current.hasDeparted).toBe(false);
		expect(result.current.isFading).toBe(false);
		expect(onDepart).not.toHaveBeenCalled();
	});
});
