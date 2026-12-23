import type { TimeTableRow } from "../types";
import type { FavoriteTrainData } from "./storage";
import {
	type DepartureTimes,
	getDepartureDate,
	isDepartureTimeUnknown,
	UNKNOWN_DELAY_LIMIT_MS,
} from "./trainUtils";

/**
 * Train numbers come back every day, so a saved favorite belongs to the train
 * that leaves within this time of it.
 */
export const SAME_TRAIN_MS = 12 * 60 * 60_000;

/**
 * When a favorite of this departure and its alerts expire: 10 minutes after the
 * train leaves, or after the board stops waiting for a train that is late by an
 * unknown time.
 */
export function getRemoveAfter(departure: DepartureTimes): Date {
	const wait = isDepartureTimeUnknown(departure) ? UNKNOWN_DELAY_LIMIT_MS : 0;
	return new Date(getDepartureDate(departure).getTime() + wait + 10 * 60_000);
}

/** Whether the favorite is for this departure, not for another day's train. */
export function isFavoriteFor(
	favorite: FavoriteTrainData | undefined,
	departure: TimeTableRow,
): favorite is FavoriteTrainData {
	if (!favorite?.highlighted) return false;
	if (!favorite.removeAfter) return true;
	const difference =
		Date.parse(favorite.removeAfter) - getRemoveAfter(departure).getTime();
	return Math.abs(difference) < SAME_TRAIN_MS;
}
