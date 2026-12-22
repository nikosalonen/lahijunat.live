import { useCallback, useEffect, useRef, useState } from "preact/hooks";
import { hapticImpact } from "@/utils/haptics";

const SWIPE_THRESHOLD = 60; // px required to trigger action
const SWIPE_RESISTANCE = 0.4; // Resistance factor for visual feedback

/** Touch-only sideways swipe that triggers `onSwipe` when released far enough. */
export function useSwipeAction(onSwipe: () => void) {
	const [swipeOffset, setSwipeOffset] = useState(0);
	const [isSettling, setIsSettling] = useState(false);
	const touchStartRef = useRef<{ x: number; y: number } | null>(null);
	const isSwipingRef = useRef(false);
	const hasTriggeredRef = useRef(false);
	const swipeTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);

	// Clear swipe timeout on unmount
	useEffect(() => {
		return () => {
			if (swipeTimeoutRef.current) {
				clearTimeout(swipeTimeoutRef.current);
			}
		};
	}, []);

	const onTouchStart = useCallback((e: TouchEvent) => {
		if (e.touches.length !== 1) return;
		const touch = e.touches[0];
		touchStartRef.current = { x: touch.clientX, y: touch.clientY };
		isSwipingRef.current = false;
		hasTriggeredRef.current = false;
		setIsSettling(false);
	}, []);

	const onTouchMove = useCallback((e: TouchEvent) => {
		if (!touchStartRef.current || e.touches.length !== 1) return;

		const touch = e.touches[0];
		const deltaX = touch.clientX - touchStartRef.current.x;
		const deltaY = touch.clientY - touchStartRef.current.y;

		// If vertical movement is dominant at the start, don't start a swipe
		if (!isSwipingRef.current) {
			if (Math.abs(deltaY) > 10 && Math.abs(deltaY) > Math.abs(deltaX)) {
				// Vertical scroll - don't interfere
				touchStartRef.current = null;
				return;
			}
			if (Math.abs(deltaX) > 10) {
				isSwipingRef.current = true;
			}
		}

		if (isSwipingRef.current) {
			// Prevent vertical scroll while swiping horizontally
			e.preventDefault();
			setSwipeOffset(deltaX);
		}
	}, []);

	const onTouchEnd = useCallback(() => {
		if (!touchStartRef.current) return;

		const triggered =
			Math.abs(swipeOffset) >= SWIPE_THRESHOLD && !hasTriggeredRef.current;

		if (triggered) {
			hasTriggeredRef.current = true;
			// Trigger haptic feedback
			if (navigator.vibrate) {
				navigator.vibrate(10);
			}
			hapticImpact();
			onSwipe();
		}

		// Animate back to center
		setIsSettling(true);
		setSwipeOffset(0);

		// Clear any existing timeout before setting a new one
		if (swipeTimeoutRef.current) {
			clearTimeout(swipeTimeoutRef.current);
		}

		// Reset state after transition
		swipeTimeoutRef.current = setTimeout(() => {
			setIsSettling(false);
			swipeTimeoutRef.current = null;
		}, 300);

		touchStartRef.current = null;
		isSwipingRef.current = false;
	}, [swipeOffset, onSwipe]);

	// Handle touch cancel (OS interruption) - reset state without triggering action
	const onTouchCancel = useCallback(() => {
		// Animate back to center
		setIsSettling(true);
		setSwipeOffset(0);

		// Clear any existing timeout before setting a new one
		if (swipeTimeoutRef.current) {
			clearTimeout(swipeTimeoutRef.current);
		}

		// Reset state after transition
		swipeTimeoutRef.current = setTimeout(() => {
			setIsSettling(false);
			swipeTimeoutRef.current = null;
		}, 300);

		touchStartRef.current = null;
		isSwipingRef.current = false;
		hasTriggeredRef.current = false;
	}, []);

	const direction: "left" | "right" | null =
		swipeOffset > 20 ? "right" : swipeOffset < -20 ? "left" : null;

	return {
		offset: swipeOffset * SWIPE_RESISTANCE,
		direction,
		isSettling,
		handlers: { onTouchStart, onTouchMove, onTouchEnd, onTouchCancel },
	};
}
