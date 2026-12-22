import type { Train } from "../types";
import { getFinalStop } from "./boardRow";
import { getDepartureDate } from "./trainUtils";

/** How many departing trains a station board asks for at a time. */
export const STATION_BATCH = 30;

const PAST_LIMIT_MS = 2 * 60_000;

/**
 * One entry per departure from the station, starting at that departure, so a
 * ring line train that calls twice is listed twice. `limit` is how many trains
 * were asked for, and `now` is in milliseconds.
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
			.filter(({ time }) => now - time <= PAST_LIMIT_MS),
	);

	// A full answer was cut off somewhere. Past the last train's first departure,
	// trains we did not get could be missing between the later calls we have.
	// Scheduled time, so that one late train does not stretch what is covered.
	const end =
		trains.length >= limit
			? Math.max(
					...departuresByTrain.flatMap(([first]) =>
						first ? Date.parse(first.entry.timeTableRows[0].scheduledTime) : [],
					),
				)
			: Number.POSITIVE_INFINITY;

	return departuresByTrain
		.flatMap((departures) =>
			departures.filter(({ time }, call) => call === 0 || time <= end),
		)
		.filter(({ entry }) => getFinalStop(entry.timeTableRows) !== null)
		.sort((a, b) => a.time - b.time)
		.map(({ entry }) => entry);
}
