/** @format */

import type { ActiveMessage } from "./passengerInfo";

const PAGE_OPENED_AT = Date.now();

// The app polls every 60 s and caches each response for 60 s, so an
// announcement can reach the page up to about two minutes after it went live.
const ARRIVAL_GRACE_MS = 2 * 60_000;

/**
 * Each board reports on its own. The station board can't tell which trains are
 * favorites, so the route board still has to warn about what it has shown.
 */
type Board = "station" | "route";

const reportedIds: Record<Board, Set<string>> = {
	station: new Set(),
	route: new Set(),
};

/**
 * Return the announcements that went live after the page opened and have not
 * been reported yet, and mark them as reported. Announcements that were
 * already live on opening are never returned: the board shows them anyway, so
 * only ones that appear while the user is watching need extra attention.
 * Each board reports an announcement once per page load, so re-renders and
 * remounts do not repeat a toast or pulse.
 */
export function takeNewArrivals(
	messages: ActiveMessage[],
	board: Board,
	pageOpenedAt: number = PAGE_OPENED_AT,
): ActiveMessage[] {
	const cutoff = pageOpenedAt - ARRIVAL_GRACE_MS;
	const arrivals: ActiveMessage[] = [];
	for (const message of messages) {
		if (reportedIds[board].has(message.id)) continue;
		const startedAt = Date.parse(message.startValidity);
		if (Number.isNaN(startedAt) || startedAt < cutoff) continue;
		reportedIds[board].add(message.id);
		arrivals.push(message);
	}
	return arrivals;
}

// Test-only helper to forget which announcements were reported.
export function __resetAnnouncementArrivalsForTests(): void {
	reportedIds.station.clear();
	reportedIds.route.clear();
}
