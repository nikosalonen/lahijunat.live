import type { Train } from "../types";
import { getFinalStop } from "./boardRow";
import { getDepartureDate, hasDeparted } from "./trainUtils";

/** How many departures a station board asks for at a time. */
export const STATION_BATCH = 30;

/**
 * True when the answer was cut off at `limit`, so more trains are to come.
 * Digitraffic counts departures, not trains: a ring line train with both of its
 * calls ahead uses up two.
 */
export function isFullAnswer(
	trains: Train[],
	stationCode: string,
	limit: number,
): boolean {
	const count = trains.reduce((sum, { timeTableRows }) => {
		const departuresAhead = timeTableRows.filter(
			(row) =>
				row.stationShortCode === stationCode &&
				row.type === "DEPARTURE" &&
				!row.actualTime,
		).length;
		return sum + Math.max(1, departuresAhead);
	}, 0);
	return count >= limit;
}

/**
 * One entry per departure from the station, starting at that departure, so a
 * ring line train that calls twice is listed twice. `limit` is how many
 * departures were asked for, and `now` is in milliseconds.
 */
export function expandDepartures(
	trains: Train[],
	stationCode: string,
	now: number,
	limit: number,
): Train[] {
	const departuresByTrain = trains.map((train) =>
		train.timeTableRows
			.flatMap((row, index) => {
				const boardable =
					row.stationShortCode === stationCode &&
					row.type === "DEPARTURE" &&
					row.trainStopping &&
					row.commercialStop;
				if (!boardable) return [];

				const time = getDepartureDate(row).getTime();
				const entry: Train = {
					...train,
					originDepartureTime: train.timeTableRows[0].scheduledTime,
					timeTableRows: train.timeTableRows.slice(index),
				};
				return { entry, time };
			})
			.filter(({ entry }) => !hasDeparted(entry.timeTableRows, now)),
	);

	// A full answer was cut off somewhere. Past the last train's first departure,
	// trains we did not get could be missing between the later calls we have.
	// Scheduled time, so that one late train does not stretch what is covered.
	const end = isFullAnswer(trains, stationCode, limit)
		? Math.max(
				...departuresByTrain.flatMap(([first]) =>
					first ? Date.parse(first.entry.timeTableRows[0].scheduledTime) : [],
				),
			)
		: Number.POSITIVE_INFINITY;

	return departuresByTrain
		.flatMap((departures) =>
			departures.filter(
				({ entry }, call) =>
					call === 0 || Date.parse(entry.timeTableRows[0].scheduledTime) <= end,
			),
		)
		.filter(({ entry }) => getFinalStop(entry.timeTableRows) !== null)
		.sort((a, b) => a.time - b.time)
		.map(({ entry }) => entry);
}
