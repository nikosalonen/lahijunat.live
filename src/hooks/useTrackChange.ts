import { useEffect, useRef, useState } from "preact/hooks";
import { showToast } from "@/utils/toast";
import { t } from "../utils/translations";

const STORAGE_KEY = "trackMemory";
const MAX_AGE_MS = 60 * 60 * 1000;
const MAX_ENTRIES = 1000;
// Well under MAX_AGE_MS, so a train that is still on the screen is never dropped
const RENEW_AFTER_MS = 10 * 60 * 1000;
// How long a newly found change waits for the favorite status to load
const TOAST_WAIT_MS = 2000;

interface TrackEntry {
	/** The last track the route board has seen, or else the first one seen. */
	track: string;
	/** The train's version when this was saved. */
	version?: number;
	/** When the journey was last seen. */
	timestamp: number;
	originalTrack?: string;
}

/** The stored journeys that were seen recently enough to be trusted. */
function readTrackMemory(now: number): Record<string, TrackEntry> {
	try {
		const stored = JSON.parse(localStorage.getItem(STORAGE_KEY) || "{}");
		return Object.fromEntries(
			Object.entries<TrackEntry>(stored ?? {}).filter(
				([, entry]) => now - (entry?.timestamp ?? 0) <= MAX_AGE_MS,
			),
		);
	} catch {
		return {};
	}
}

function writeTrackMemory(memory: Record<string, TrackEntry>) {
	let entries = Object.entries(memory);
	if (entries.length > MAX_ENTRIES) {
		entries = entries
			.sort(([, a], [, b]) => b.timestamp - a.timestamp)
			.slice(0, MAX_ENTRIES);
	}
	try {
		localStorage.setItem(
			STORAGE_KEY,
			JSON.stringify(Object.fromEntries(entries)),
		);
	} catch {
		// Storage is full or blocked: the hook's own state still holds the change
	}
}

/**
 * The track the journey was first seen on, when it differs from the current
 * one. Shows a toast when a favorite train's track changes.
 */
export function useTrackChange({
	journeyKey,
	track,
	version,
	line,
	isFavorite,
}: {
	journeyKey: string;
	track: string | undefined;
	version?: number;
	line: string;
	/** Left out on the station board, which can't tell. */
	isFavorite?: boolean;
}): { previousTrack: string | null } {
	const seenRef = useRef<{
		journeyKey: string;
		track: string;
		originalTrack: string;
		savedAt: number;
	} | null>(null);
	const canWarn = isFavorite !== undefined;
	const [original, setOriginal] = useState<{
		journeyKey: string;
		track: string;
	} | null>(null);
	const [newChange, setNewChange] = useState<{
		journeyKey: string;
		track: string;
	} | null>(null);

	// Runs after every render, not on [journeyKey, track]: a train that stays on
	// its track still has to renew its stored entry.
	useEffect(() => {
		if (!track) return;
		const now = Date.now();
		const seen =
			seenRef.current?.journeyKey === journeyKey ? seenRef.current : null;
		if (seen?.track === track && now - seen.savedAt <= RENEW_AFTER_MS) return;

		const memory = readTrackMemory(now);
		const stored = memory[journeyKey];
		// Saved trains can be older than what another board has seen since
		const isOldCopy =
			version !== undefined && version < (stored?.version ?? version);
		if (isOldCopy) return;

		const lastTrack = seen?.track ?? stored?.track;
		const originalTrack =
			seen?.originalTrack ?? stored?.originalTrack ?? stored?.track ?? track;

		// The station board leaves a change for the route board to find
		memory[journeyKey] =
			stored && !canWarn
				? { ...stored, originalTrack, timestamp: now }
				: { track, version, originalTrack, timestamp: now };
		writeTrackMemory(memory);
		seenRef.current = { journeyKey, track, originalTrack, savedAt: now };

		if (!seen) setOriginal({ journeyKey, track: originalTrack });
		if (lastTrack && lastTrack !== track) setNewChange({ journeyKey, track });
	});

	// Forget the change after a while, so that hearting the train later does not
	// announce old news
	useEffect(() => {
		if (!newChange) return;
		const timeout = setTimeout(() => setNewChange(null), TOAST_WAIT_MS);
		return () => clearTimeout(timeout);
	}, [newChange]);

	const toastedRef = useRef<typeof newChange>(null);
	useEffect(() => {
		if (!isFavorite || newChange?.journeyKey !== journeyKey) return;
		if (toastedRef.current === newChange) return;
		toastedRef.current = newChange;
		showToast(
			`${t("trackChangedNotification")}: ${line} → ${t("track")} ${newChange.track}`,
			"warning",
			6000,
		);
	}, [newChange, isFavorite, journeyKey, line]);

	const changed =
		track && original?.journeyKey === journeyKey && original.track !== track;
	return { previousTrack: changed ? original.track : null };
}
