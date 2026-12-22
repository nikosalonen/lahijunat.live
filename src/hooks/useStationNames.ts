import { useCallback, useEffect, useMemo, useState } from "preact/hooks";
import type { Station } from "../types";
import { fetchAllStationNames } from "../utils/api";

/**
 * Finds a station's Finnish name by its code, or gives the code back.
 * `stations` holds commuter stations only, so when one of `codes` is not among
 * them (e.g. Tampere), the names of the whole network are loaded too.
 */
export function useStationNames(
	stations: Station[],
	/** The codes to be named. A new array tries again after a failed load. */
	codes: string[],
): (code: string) => string {
	const names = useMemo(
		() => new Map(stations.map(({ shortCode, name }) => [shortCode, name])),
		[stations],
	);
	const [allNames, setAllNames] = useState<Map<string, string> | null>(null);

	const isNameMissing = !allNames && codes.some((code) => !names.has(code));
	useEffect(() => {
		if (!isNameMissing) return;
		let isCurrent = true;
		fetchAllStationNames()
			.then((loaded) => {
				if (isCurrent) setAllNames(loaded);
			})
			.catch(() => {
				// The code is shown meanwhile
			});
		return () => {
			isCurrent = false;
		};
	}, [isNameMissing, codes]);

	return useCallback(
		(code: string) => names.get(code) ?? allNames?.get(code) ?? code,
		[names, allNames],
	);
}
