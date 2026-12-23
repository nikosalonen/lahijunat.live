import { useCallback, useState } from "preact/hooks";
import { hapticLight } from "../utils/haptics";

const STORAGE_KEY = "hideSlowTrains";

const readChoice = () => {
	if (typeof window === "undefined") return false;
	try {
		return localStorage.getItem(STORAGE_KEY) === "true";
	} catch {
		return false;
	}
};

/** The reader's choice to leave slow trains off the board, kept in the browser. */
export function useHideSlowTrains() {
	const [hideSlowTrains, setHideSlowTrains] = useState(readChoice);

	const toggleHideSlowTrains = useCallback(() => {
		const next = !hideSlowTrains;
		hapticLight();
		setHideSlowTrains(next);
		try {
			localStorage.setItem(STORAGE_KEY, String(next));
		} catch {
			// Storage is full or blocked: the choice lasts until the page closes
		}
	}, [hideSlowTrains]);

	return { hideSlowTrains, toggleHideSlowTrains };
}
