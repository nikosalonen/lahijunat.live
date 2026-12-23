import type { Duration, TimeTableRow, Train } from "../types";

/**
 * Format an ISO date string as a Finnish time in Helsinki time, whatever
 * time zone the browser reports.
 * @param date - ISO date string to format
 * @param includeSeconds - Whether to include seconds in the output (default: false)
 */
export const formatTime = (date: string, includeSeconds = false) => {
	return new Date(date).toLocaleTimeString("fi-FI", {
		timeZone: "Europe/Helsinki",
		hour: "2-digit",
		minute: "2-digit",
		...(includeSeconds && { second: "2-digit" }),
	});
};

/**
 * Calculate a duration between two timestamps and express it as hours and minutes.
 */
export const calculateDuration = (
	start: Date | string,
	end: Date | string,
): Duration => {
	const startMs =
		typeof start === "string" ? new Date(start).getTime() : start.getTime();
	const endMs =
		typeof end === "string" ? new Date(end).getTime() : end.getTime();
	const durationMinutes = Math.round((endMs - startMs) / (1000 * 60));
	return {
		hours: Math.floor(durationMinutes / 60),
		minutes: durationMinutes % 60,
	};
};

/**
 * Format a duration for display: "54 min", "1 h 5 min" or "2 h". The units
 * read the same in Finnish, Swedish and English.
 */
export const formatDuration = ({ hours, minutes }: Duration): string => {
	if (hours === 0) return `${minutes} min`;
	if (minutes === 0) return `${hours} h`;
	return `${hours} h ${minutes} min`;
};

/** What tells when a train leaves. The alert server has null for missing data. */
export interface DepartureTimes {
	scheduledTime: string;
	liveEstimateTime?: string | null;
	actualTime?: string | null;
	unknownDelay?: boolean | null;
	cancelled: boolean;
}

/**
 * Resolve a timetable row into an accurate departure moment prioritising realtime data.
 */
export const getDepartureDate = (row: DepartureTimes): Date => {
	return new Date(row.actualTime ?? row.liveEstimateTime ?? row.scheduledTime);
};

/** How long past its time a train waits for the report that it has left. */
export const DEPARTURE_REPORT_LIMIT_MS = 2 * 60_000;
/** The same for a train that is late by an unknown time. */
export const UNKNOWN_DELAY_LIMIT_MS = 2 * 60 * 60_000;
/**
 * How long past its time a cancelled train stays on the board. Late trains are
 * often cancelled 10 to 30 minutes after their time, when people still wait for
 * them. Much longer would fill the board on a day with many cancellations.
 */
const CANCELLED_LIMIT_MS = 30 * 60_000;

/** Whether the train has no departure time to go by, not even an estimate. */
export const isDepartureTimeUnknown = (departure: DepartureTimes): boolean =>
	departure.unknownDelay === true &&
	!departure.actualTime &&
	!departure.liveEstimateTime;

const getReportLimit = (departure: DepartureTimes): number => {
	if (isDepartureTimeUnknown(departure)) return UNKNOWN_DELAY_LIMIT_MS;
	return departure.cancelled ? CANCELLED_LIMIT_MS : DEPARTURE_REPORT_LIMIT_MS;
};

/** A train past its time that may not have left yet. */
export const isWaitingForReport = (
	departure: DepartureTimes,
	now: number,
): boolean => {
	if (departure.actualTime || departure.cancelled) return false;
	const lateBy = now - getDepartureDate(departure).getTime();
	return lateBy >= 0 && lateBy < getReportLimit(departure);
};

/**
 * Whether a train has left. `rows` starts from the departure.
 *
 * Most trains leave some seconds after their time, and Digitraffic reports it
 * about half a minute later. Until then the train is taken to be at the
 * platform. The limits are for reports that never come, or can't reach a phone
 * without a signal.
 */
export function hasDeparted(rows: TimeTableRow[], now: number): boolean {
	// A later stop's report will do, in case this station's went missing
	if (rows.some(({ actualTime }) => actualTime)) return true;

	const [departure] = rows;
	return (
		now - getDepartureDate(departure).getTime() >= getReportLimit(departure)
	);
}

/**
 * Resolve a timetable row into an arrival moment using live estimates when available.
 */
export const getArrivalDate = (row: Train["timeTableRows"][0]): Date => {
	return new Date(row.liveEstimateTime ?? row.scheduledTime);
};

/** How much longer or shorter than the median counts as a different speed. */
const SPEED_MARGIN = 0.15;

/**
 * Real minutes a journey must differ by before it is called fast or slow.
 *
 * A percentage on its own labels trains over a difference the timetable can
 * barely express. Ainola→Jokela has a median of 11 minutes, so 15% is 1.65
 * minutes and a two-minute timetable gap reads as "slow" even though every
 * train is the same R service and the gap is dwell time. Asking for a few
 * real minutes as well keeps the label for the cases it was meant for, such
 * as the two ring-rail directions between Helsinki and the airport: 28
 * minutes one way against 33 the other.
 *
 * That airport case is closer than it looks. A 33-minute journey is slow only
 * while the median is 28 or under, and HKI→LEN sits at exactly 28 while
 * LEN→HKI is already 29. Move this constant, or let the median drift by a
 * minute, and the example stops holding — check it against real data rather
 * than assuming it still applies.
 */
const MIN_SPEED_DIFFERENCE_MINUTES = 3;

export type DurationSpeedType = "fast" | "slow" | "normal";

/**
 * How one journey's length compares with the other trains on the same route.
 *
 * A train has to be both proportionally and materially different from the
 * median to earn a label; anything else is "normal". Order does not matter —
 * the durations are sorted here, because a median read off an unsorted array
 * is silently an arbitrary element and nothing would throw.
 *
 * Two consequences worth knowing. An even-numbered list takes the upper of
 * the two middle values, not their mean. And on a route whose median is 3
 * minutes or less the fast threshold falls to zero or below, so nothing there
 * is ever "fast" — which is the intended direction on a hop that short.
 */
export const classifyDuration = (
	durationMinutes: number,
	durations: number[],
): DurationSpeedType => {
	// A single unparseable scheduledTime would otherwise make every threshold
	// NaN and quietly turn the label off for the whole route
	const sortedDurations = durations
		.filter((duration) => Number.isFinite(duration))
		.sort((a, b) => a - b);
	if (sortedDurations.length < 2) return "normal";

	const median = sortedDurations[Math.floor(sortedDurations.length / 2)];
	const slowThreshold = Math.max(
		median * (1 + SPEED_MARGIN),
		median + MIN_SPEED_DIFFERENCE_MINUTES,
	);
	const fastThreshold = Math.min(
		median * (1 - SPEED_MARGIN),
		median - MIN_SPEED_DIFFERENCE_MINUTES,
	);

	if (durationMinutes <= fastThreshold) return "fast";
	if (durationMinutes >= slowThreshold) return "slow";
	return "normal";
};
