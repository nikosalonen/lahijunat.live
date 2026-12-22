import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { getFavoritesSync, initStorage } from "../utils/storage";

const MOVE_MS = 300;

/** The rows inside `list`, by their key. */
const findRows = (list: HTMLElement | null) =>
	new Map(
		[...(list?.querySelectorAll<HTMLElement>("[data-journey-key]") ?? [])].map(
			(row) => [row.dataset.journeyKey as string, row],
		),
	);

/**
 * The saved favorites, for keeping them at the top of a list. When they change,
 * the rows inside `listRef` glide to their new places.
 */
export function usePinnedFavorites() {
	const [favorites, setFavorites] = useState(getFavoritesSync);
	const listRef = useRef<HTMLDivElement>(null);
	const oldTopsRef = useRef(new Map<string, number>());

	useEffect(() => {
		let isMounted = true;
		void initStorage().then(() => {
			if (isMounted) setFavorites(getFavoritesSync());
		});

		const handleChange = () => {
			// Measured now, because the next render moves the rows
			for (const [key, row] of findRows(listRef.current)) {
				oldTopsRef.current.set(key, row.getBoundingClientRect().top);
			}
			setFavorites(getFavoritesSync());
		};
		window.addEventListener("favorites-changed", handleChange);
		return () => {
			isMounted = false;
			window.removeEventListener("favorites-changed", handleChange);
		};
	}, []);

	useLayoutEffect(() => {
		const oldTops = oldTopsRef.current;
		oldTopsRef.current = new Map();
		if (oldTops.size === 0) return;
		// The reduced-motion rule in global.css does not reach script animations
		if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;

		for (const [key, row] of findRows(listRef.current)) {
			const oldTop = oldTops.get(key);
			if (oldTop === undefined) continue;
			const distance = oldTop - row.getBoundingClientRect().top;
			if (distance === 0) continue;
			row.animate(
				[{ transform: `translateY(${distance}px)` }, { transform: "none" }],
				{ duration: MOVE_MS, easing: "ease-out" },
			);
		}
	}, [favorites]);

	return { favorites, listRef };
}
