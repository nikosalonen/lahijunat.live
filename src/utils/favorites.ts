import type { TimeTableRow } from "../types";
import type { FavoriteTrainData } from "./storage";
import { getDepartureDate } from "./trainUtils";

/**
 * Train numbers come back every day, so a saved favorite belongs to the train
 * that leaves within this time of it.
 */
export const SAME_TRAIN_MS = 12 * 60 * 60_000;

/** When a favorite of this departure expires: 10 minutes after it. */
export const getRemoveAfter = (departure: TimeTableRow): Date =>
	new Date(getDepartureDate(departure).getTime() + 10 * 60_000);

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
