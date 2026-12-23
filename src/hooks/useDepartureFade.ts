import { useEffect, useRef, useState } from "preact/hooks";

interface Args {
	departed: boolean;
	/** Called once the departed row has faded out. */
	onDepart?: () => void;
	/** Called when a departed train turns out not to have left after all. */
	onReappear?: () => void;
}

/** Shows a departed row grayed out for a moment, then fades it away. */
export function useDepartureFade({ departed, onDepart, onReappear }: Args) {
	const [hasDeparted, setHasDeparted] = useState(false);
	const [opacity, setOpacity] = useState(1);

	// Track depart/undepart transitions
	useEffect(() => {
		if (departed && !hasDeparted) {
			setHasDeparted(true);
		} else if (!departed && hasDeparted) {
			setHasDeparted(false);
			onReappear?.();
		}
	}, [departed, hasDeparted, onReappear]);

	// Drive fade animation based on hasDeparted state
	// First show grayed-out state, then fade out after a delay
	const fadeRafRef = useRef<number | null>(null);
	const fadeDelayRef = useRef<ReturnType<typeof setTimeout> | null>(null);
	const departFallbackRef = useRef<ReturnType<typeof setTimeout> | null>(null);
	// Keep the latest onDepart reachable from timers without re-running the
	// effect (the parent passes a new inline closure on every render)
	const onDepartRef = useRef(onDepart);
	onDepartRef.current = onDepart;

	useEffect(() => {
		if (!hasDeparted) {
			if (fadeRafRef.current !== null) {
				cancelAnimationFrame(fadeRafRef.current);
				fadeRafRef.current = null;
			}
			if (fadeDelayRef.current !== null) {
				clearTimeout(fadeDelayRef.current);
				fadeDelayRef.current = null;
			}
			if (departFallbackRef.current !== null) {
				clearTimeout(departFallbackRef.current);
				departFallbackRef.current = null;
			}
			setOpacity(1);
			return;
		}

		// Keep opacity at 1 initially to show grayed-out state
		setOpacity(1);

		// After delay, start the fade-out animation
		fadeDelayRef.current = setTimeout(() => {
			const rafId = requestAnimationFrame(() => {
				setOpacity(0);
			});
			fadeRafRef.current = rafId;
			// Fallback: if the opacity transition never completes (e.g. the row
			// is display:none so transitionend never fires), still notify the
			// parent after the transition duration (700ms) plus a margin.
			departFallbackRef.current = setTimeout(() => {
				departFallbackRef.current = null;
				onDepartRef.current?.();
			}, 1200);
		}, 2000); // 2 second delay to show grayed-out state

		return () => {
			if (fadeDelayRef.current !== null) {
				clearTimeout(fadeDelayRef.current);
				fadeDelayRef.current = null;
			}
			if (fadeRafRef.current !== null) {
				cancelAnimationFrame(fadeRafRef.current);
				fadeRafRef.current = null;
			}
			if (departFallbackRef.current !== null) {
				clearTimeout(departFallbackRef.current);
				departFallbackRef.current = null;
			}
		};
	}, [hasDeparted]);

	const onTransitionEnd = (e: TransitionEvent) => {
		// Children have their own transitions, which bubble up to the row
		if (e.target !== e.currentTarget) return;
		if (e.propertyName === "opacity" && hasDeparted && opacity === 0) {
			if (departFallbackRef.current !== null) {
				clearTimeout(departFallbackRef.current);
				departFallbackRef.current = null;
			}
			onDepart?.();
		}
	};

	return {
		hasDeparted,
		isFading: hasDeparted && opacity < 1,
		onTransitionEnd,
	};
}
