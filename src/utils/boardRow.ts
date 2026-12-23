import type { TimeTableRow, Train } from "../types";
import {
	calculateDuration,
	classifyDuration,
	type DurationSpeedType,
	getDepartureDate,
	hasDeparted,
	isDepartureTimeUnknown,
} from "./trainUtils";

/** Only primitives, so two models can be compared field by field. */
export interface BoardRowModel {
	/** `${trainNumber}-${scheduled departure ISO}` */
	key: string;
	line: string;
	/** ISO */
	scheduledTime: string;
	/** ISO live estimate, only when more than 1 minute late */
	newTime: string | null;
	unknownDelay: boolean;
	/** ISO; live when more than 1 minute late */
	arrivalTime: string | null;
	/** Station short code */
	finalStop: string;
	track: string;
	arrivalTrack: string | null;
	/** The train or its departure is cancelled, or it skips the destination */
	cancelled: boolean;
	departed: boolean;
	/** 0..30, otherwise null */
	minutesLeft: number | null;
	/** minutesLeft is 0..5 */
	leavingSoon: boolean;
	durationMinutes: number | null;
	speed: DurationSpeedType;
}

const AIRPORT_CODE = "LEN";
const MAX_MINUTES_LEFT = 30;
const LEAVING_SOON_MINUTES = 5;

const minutesBetween = (start: Date | string, end: string): number => {
	const { hours, minutes } = calculateDuration(start, end);
	return hours * 60 + minutes;
};

/** The live estimate, when it is late enough to be worth showing. */
const lateEstimate = (row: TimeTableRow): string | null =>
	row.liveEstimateTime && (row.differenceInMinutes ?? 0) > 1
		? row.liveEstimateTime
		: null;

/**
 * The stop a board names as the train's destination. The airport wins over the
 * end of the line, because ring line trains end where they started.
 */
export function getFinalStop(rows: TimeTableRow[]): string | null {
	const later = rows.slice(1);
	// A shortened train never reaches its cancelled stops. A fully cancelled
	// one keeps them, so riders still recognise it.
	const running = later.filter((row) => !row.cancelled);
	const stops = running.length > 0 ? running : later;

	if (stops.some((row) => row.stationShortCode === AIRPORT_CODE)) {
		return AIRPORT_CODE;
	}

	const lastArrival = stops.findLast(
		(row) => row.type === "ARRIVAL" && row.commercialStop && row.trainStopping,
	);
	return lastArrival?.stationShortCode ?? null;
}

/** The train's stops from `stationCode` on, and its arrival at the destination. */
function findTrip(
	train: Train,
	stationCode: string,
	destinationCode: string | null,
) {
	const departureIndex = train.timeTableRows.findIndex(
		(row) => row.stationShortCode === stationCode && row.type === "DEPARTURE",
	);
	if (departureIndex === -1) return null;

	// Earlier rows are stops the train has already made when it gets here
	const rows = train.timeTableRows.slice(departureIndex);
	const arrival = rows.find(
		(row) => row.stationShortCode === destinationCode && row.type === "ARRIVAL",
	);
	return { rows, departure: rows[0], arrival };
}

/**
 * The timetable minutes of every trip on the route, for telling which trains
 * are slow. Live times are left out: a delay does not make a route longer.
 */
export function getRouteDurations(
	trains: Train[],
	stationCode: string,
	destinationCode: string,
): number[] {
	return trains.flatMap((train) => {
		const trip = findTrip(train, stationCode, destinationCode);
		return trip?.arrival
			? minutesBetween(trip.departure.scheduledTime, trip.arrival.scheduledTime)
			: [];
	});
}

/**
 * One board row for a train leaving `stationCode`, or null if it does not.
 * `destinationCode` is null on a station board.
 */
export function buildBoardRow(
	train: Train,
	stationCode: string,
	destinationCode: string | null,
	now: Date,
	routeDurations?: number[],
): BoardRowModel | null {
	const trip = findTrip(train, stationCode, destinationCode);
	if (!trip) return null;
	const { rows, departure, arrival } = trip;

	// A train that skips the reader's destination is no use to them either
	const cancelled =
		train.cancelled || departure.cancelled || arrival?.cancelled === true;
	const departureDate = getDepartureDate(departure);
	const msToDeparture = departureDate.getTime() - now.getTime();
	const departed = hasDeparted(rows, now.getTime());

	// A train at the platform past its time has 0 minutes left
	const wholeMinutes = Math.max(0, Math.floor(msToDeparture / 60_000));
	const minutesLeft =
		!cancelled &&
		!departed &&
		wholeMinutes <= MAX_MINUTES_LEFT &&
		!(msToDeparture < 0 && isDepartureTimeUnknown(departure))
			? wholeMinutes
			: null;

	let arrivalTime: string | null = null;
	let durationMinutes: number | null = null;
	let speed: DurationSpeedType = "normal";
	if (arrival) {
		const liveArrival = cancelled ? null : lateEstimate(arrival);
		arrivalTime = liveArrival ?? arrival.scheduledTime;
		durationMinutes = minutesBetween(
			departureDate,
			arrival.liveEstimateTime ?? arrival.scheduledTime,
		);
		// Scheduled times only: a delay must not make a route look slow
		if (routeDurations) {
			speed = classifyDuration(
				minutesBetween(departure.scheduledTime, arrival.scheduledTime),
				routeDurations,
			);
		}
	}

	return {
		key: `${train.trainNumber}-${departure.scheduledTime}`,
		line: train.commuterLineID ?? "",
		scheduledTime: departure.scheduledTime,
		newTime: cancelled ? null : lateEstimate(departure),
		unknownDelay: !cancelled && departure.unknownDelay === true,
		arrivalTime,
		finalStop: getFinalStop(rows) ?? rows[rows.length - 1].stationShortCode,
		track: departure.commercialTrack ?? "",
		arrivalTrack: arrival?.commercialTrack ?? null,
		cancelled,
		departed,
		minutesLeft,
		leavingSoon: minutesLeft !== null && minutesLeft <= LEAVING_SOON_MINUTES,
		durationMinutes,
		speed,
	};
}

/** True when a row would look the same, so it need not be drawn again. */
export function isSameRow(a: BoardRowModel, b: BoardRowModel): boolean {
	return (Object.keys(a) as (keyof BoardRowModel)[]).every(
		(field) => a[field] === b[field],
	);
}
