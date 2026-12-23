import { act, renderHook } from "@testing-library/preact";
import { describe, expect, it, vi } from "vitest";
import { useSwipeAction } from "../useSwipeAction";

const touch = (clientX: number, clientY = 0) =>
	({
		touches: [{ clientX, clientY }],
		preventDefault: vi.fn(),
	}) as unknown as TouchEvent;

const setup = () => {
	const onSwipe = vi.fn();
	const { result } = renderHook(() => useSwipeAction(onSwipe));
	// Each event gets its own act, so touchend sees the offset the move set
	const fire = (
		handler: keyof typeof result.current.handlers,
		event = touch(0),
	) => {
		act(() => {
			result.current.handlers[handler](event);
		});
	};
	return { onSwipe, result, fire };
};

describe("useSwipeAction", () => {
	it("60 px sideways calls onSwipe once", () => {
		const { onSwipe, result, fire } = setup();

		fire("onTouchStart", touch(100));
		fire("onTouchMove", touch(160));
		expect(result.current.offset).toBe(24);
		expect(result.current.direction).toBe("right");
		fire("onTouchEnd");
		fire("onTouchEnd");

		expect(onSwipe).toHaveBeenCalledTimes(1);
		expect(result.current.offset).toBe(0);
		expect(result.current.isSettling).toBe(true);
	});

	it("59 px does not", () => {
		const { onSwipe, result, fire } = setup();

		fire("onTouchStart", touch(100));
		fire("onTouchMove", touch(41));
		expect(result.current.direction).toBe("left");
		fire("onTouchEnd");

		expect(onSwipe).not.toHaveBeenCalled();
	});

	it("a vertical drag never starts a swipe", () => {
		const { onSwipe, result, fire } = setup();

		fire("onTouchStart", touch(100, 100));
		fire("onTouchMove", touch(105, 140));
		fire("onTouchMove", touch(200, 140));
		expect(result.current.offset).toBe(0);
		expect(result.current.direction).toBeNull();
		fire("onTouchEnd");

		expect(onSwipe).not.toHaveBeenCalled();
	});

	it("touchcancel does not call onSwipe", () => {
		const { onSwipe, result, fire } = setup();

		fire("onTouchStart", touch(100));
		fire("onTouchMove", touch(200));
		fire("onTouchCancel");
		fire("onTouchEnd");

		expect(onSwipe).not.toHaveBeenCalled();
		expect(result.current.offset).toBe(0);
	});
});
