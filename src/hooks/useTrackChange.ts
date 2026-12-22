import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { showToast } from "@/utils/toast";
import { getRelevantTrackInfo } from "../utils/api";
import { t } from "../utils/translations";
import type { JourneyArgs } from "./useTrainFavorite";

/**
 * Whether the train's track differs from the one first seen on this device,
 * and on which end of the journey. Shows a toast when that happens to a
 * favorite train.
 */
export function useTrackChange({
	train,
	stationCode,
	destinationCode,
	isFavorite,
}: JourneyArgs & { isFavorite: boolean }) {
	const [trackMemory, setTrackMemory] = useState<
		Record<string, { track: string; timestamp: number }>
	>({});

	// Prime trackMemory from localStorage on mount to avoid stale baseline
	useEffect(() => {
		const MAX_AGE_MS = 1 * 60 * 60 * 1000; // 1 hour
		const MAX_ENTRIES = 1000;
		const now = Date.now();

		try {
			const stored = JSON.parse(localStorage.getItem("trackMemory") || "{}");
			if (!stored || typeof stored !== "object") {
				return;
			}

			// Cleanup old entries
			const cleaned: Record<string, { track: string; timestamp: number }> = {};
			for (const [journeyKey, entry] of Object.entries(stored)) {
				const entryData = entry as { track: string; timestamp: number };
				if (entryData && typeof entryData === "object" && entryData.timestamp) {
					if (now - entryData.timestamp <= MAX_AGE_MS) {
						cleaned[journeyKey] = entryData;
					}
				}
			}

			// If too many entries, remove oldest
			const entries = Object.entries(cleaned);
			if (entries.length >= MAX_ENTRIES) {
				entries
					.sort(([, a], [, b]) => a.timestamp - b.timestamp)
					.slice(0, entries.length - MAX_ENTRIES + 1)
					.forEach(([journeyKey]) => {
						delete cleaned[journeyKey];
					});
			}

			// Update localStorage with cleaned data and prime state
			if (Object.keys(cleaned).length > 0) {
				localStorage.setItem("trackMemory", JSON.stringify(cleaned));
				setTrackMemory(cleaned);
			}
		} catch {
			// Ignore parse errors, state remains empty
		}
	}, []); // Run once on mount

	// Store and check original track for all trains (not just highlighted)
	useEffect(() => {
		const trackInfo = getRelevantTrackInfo(train, stationCode, destinationCode);
		if (!trackInfo) return;

		const currentTrack = trackInfo.track;
		const now = Date.now();
		const MAX_AGE_MS = 1 * 60 * 60 * 1000; // 1 hour
		const MAX_ENTRIES = 1000;

		// Always read the latest from localStorage (safe parse)
		let latestTrackMemory: Record<string, { track: string; timestamp: number }>;
		try {
			latestTrackMemory = JSON.parse(
				localStorage.getItem("trackMemory") || "{}",
			);
		} catch {
			latestTrackMemory = {} as Record<
				string,
				{ track: string; timestamp: number }
			>;
		}

		// Cleanup old entries
		for (const journeyKey of Object.keys(latestTrackMemory)) {
			const entry = latestTrackMemory[journeyKey];
			if (now - entry.timestamp > MAX_AGE_MS) {
				delete latestTrackMemory[journeyKey];
			}
		}

		// If too many entries, remove oldest
		const entries = Object.entries(latestTrackMemory);
		if (entries.length >= MAX_ENTRIES) {
			entries
				.sort(
					([, a], [, b]) =>
						(a as { timestamp: number }).timestamp -
						(b as { timestamp: number }).timestamp,
				)
				.slice(0, entries.length - MAX_ENTRIES + 1)
				.forEach(([journeyKey]) => {
					delete latestTrackMemory[journeyKey];
				});
		}

		// Update or add this journey
		if (
			!latestTrackMemory[trackInfo.journeyKey] ||
			latestTrackMemory[trackInfo.journeyKey].track !== currentTrack
		) {
			latestTrackMemory[trackInfo.journeyKey] = {
				track: currentTrack,
				timestamp: now,
			};
			localStorage.setItem("trackMemory", JSON.stringify(latestTrackMemory));
			setTrackMemory(latestTrackMemory); // keep state in sync
		}
	}, [train.trainNumber, train.timeTableRows, stationCode, destinationCode]);

	// Memoized track change check - determines which track changed (departure or arrival)
	const trackChangeInfo = useMemo(() => {
		const trackInfo = getRelevantTrackInfo(train, stationCode, destinationCode);
		if (!trackInfo) return { changed: false, changedSide: null };

		const currentTrack = trackInfo.track;
		const storedTrack = trackMemory[trackInfo.journeyKey]?.track;
		const trackChanged =
			storedTrack && currentTrack && storedTrack !== currentTrack;

		if (!trackChanged) return { changed: false, changedSide: null };

		// Determine which side changed (departure or arrival)
		const departureRow = train.timeTableRows.find(
			(row) => row.stationShortCode === stationCode && row.type === "DEPARTURE",
		);
		const arrivalRow = train.timeTableRows.find(
			(row) =>
				row.stationShortCode === destinationCode && row.type === "ARRIVAL",
		);

		if (!departureRow) return { changed: false, changedSide: null };

		// Check if departure track changed from stored
		const departureChanged = departureRow.commercialTrack !== storedTrack;

		// Check if arrival track changed from stored (only if arrival exists and differs from departure)
		const arrivalChanged =
			arrivalRow &&
			arrivalRow.commercialTrack !== storedTrack &&
			arrivalRow.commercialTrack !== departureRow.commercialTrack;

		// Determine which side to show the indicator on
		let changedSide: "departure" | "arrival" | null = null;
		if (departureChanged) {
			changedSide = "departure";
		} else if (arrivalChanged) {
			changedSide = "arrival";
		}

		return { changed: trackChanged, changedSide };
	}, [
		train.trainNumber,
		train.timeTableRows,
		stationCode,
		destinationCode,
		trackMemory,
	]);

	const isTrackChanged = trackChangeInfo.changed;

	// Notify via toast when a highlighted train's track changes
	const prevTrackChangedRef = useRef(false);
	useEffect(() => {
		if (isFavorite && isTrackChanged && !prevTrackChangedRef.current) {
			const trackInfo = getRelevantTrackInfo(
				train,
				stationCode,
				destinationCode,
			);
			if (trackInfo) {
				showToast(
					`${t("trackChangedNotification")}: ${train.commuterLineID} → ${t("track")} ${trackInfo.track}`,
					"warning",
					6000,
				);
			}
		}
		prevTrackChangedRef.current = !!isTrackChanged;
	}, [isTrackChanged, isFavorite, train, stationCode, destinationCode]);

	return {
		changed: Boolean(isTrackChanged),
		changedSide: trackChangeInfo.changedSide,
	};
}
