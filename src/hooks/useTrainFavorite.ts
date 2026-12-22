import { useCallback, useEffect, useRef, useState } from "preact/hooks";
import {
	buildAlertTarget,
	onFavoriteAdded,
	unsubscribeTrainAlerts,
} from "@/utils/pushAlerts";
import {
	getFavoritesSync,
	initStorage,
	removeFavorite,
	setFavorite,
	updateFavorite,
} from "@/utils/storage";
import type { Train } from "../types";
import { hapticImpact } from "../utils/haptics";
import { getDepartureDate } from "../utils/trainUtils";

/** A train on the route the user is looking at. */
export interface JourneyArgs {
	train: Train;
	stationCode: string;
	destinationCode: string;
}

/**
 * The train's favorite state. Also keeps the saved favorite up to date: drops
 * it when it expires, and follows changes to the departure time and track.
 */
export function useTrainFavorite({
	train,
	stationCode,
	destinationCode,
	now,
	fromName,
	toName,
}: JourneyArgs & {
	now: Date;
	/** Finnish names of the route's stations, for the push alert title. */
	fromName?: string;
	toName?: string;
}) {
	const [isFavorite, setIsFavorite] = useState(false);

	// Saved favorites load after the first render. The effect below then runs
	// again, because until now it may have read an empty cache.
	const [isStorageLoaded, setIsStorageLoaded] = useState(false);
	useEffect(() => {
		let isMounted = true;
		void initStorage().then(() => {
			if (isMounted) setIsStorageLoaded(true);
		});
		return () => {
			isMounted = false;
		};
	}, []);

	// The train that was tapped before the storage had loaded, until its save is
	// done. Finding nothing saved for it proves nothing while the save waits.
	const tappedWhileLoadingRef = useRef<string | null>(null);
	const forgetTap = () => {
		tappedWhileLoadingRef.current = null;
	};

	useEffect(() => {
		// Load highlighted state from storage (sync read from cache)
		const favorites = getFavoritesSync();
		const trainData = favorites[train.trainNumber];

		if (trainData) {
			// Check if the highlight has expired
			if (trainData.removeAfter && new Date(trainData.removeAfter) < now) {
				// Remove expired highlight
				removeFavorite(train.trainNumber).catch((err) => {
					console.warn(
						"[useTrainFavorite] Failed to remove expired favorite:",
						err,
					);
				});
				setIsFavorite(false);
			} else {
				setIsFavorite(trainData.highlighted);

				// Check for track changes
				const departureRow = train.timeTableRows.find(
					(row) =>
						row.stationShortCode === stationCode && row.type === "DEPARTURE",
				);

				// Keep removeAfter in sync if departure estimate drifts significantly (>1 min)
				if (departureRow && trainData?.removeAfter) {
					const latestDeparture = getDepartureDate(departureRow);
					const desiredRemoveAfter = new Date(
						latestDeparture.getTime() + 10 * 60 * 1000,
					);
					const currentRemoveAfter = new Date(trainData.removeAfter);
					const driftMinutes =
						Math.abs(
							desiredRemoveAfter.getTime() - currentRemoveAfter.getTime(),
						) /
						(1000 * 60);
					if (driftMinutes > 1) {
						updateFavorite(train.trainNumber, {
							removeAfter: desiredRemoveAfter.toISOString(),
						}).catch((err) => {
							console.warn(
								"[useTrainFavorite] Failed to update favorite removeAfter:",
								err,
							);
						});
					}
				}

				if (
					departureRow &&
					trainData.track &&
					departureRow.commercialTrack !== trainData.track
				) {
					// Track has changed, update the stored track
					updateFavorite(train.trainNumber, {
						track: departureRow.commercialTrack,
						trackChanged: true,
					}).catch((err) => {
						console.warn(
							"[useTrainFavorite] Failed to update track change:",
							err,
						);
					});
				} else if (departureRow && !trainData.track) {
					// First time storing track
					updateFavorite(train.trainNumber, {
						track: departureRow.commercialTrack,
					}).catch((err) => {
						console.warn(
							"[useTrainFavorite] Failed to update track info:",
							err,
						);
					});
				}
			}
		} else if (tappedWhileLoadingRef.current !== train.trainNumber) {
			setIsFavorite(false);
		}
	}, [
		train.trainNumber,
		now,
		train.timeTableRows,
		stationCode,
		isStorageLoaded,
	]);

	const toggleFavorite = useCallback(() => {
		const newFavorite = !isFavorite;
		if (!isStorageLoaded) tappedWhileLoadingRef.current = train.trainNumber;
		hapticImpact();
		setIsFavorite(newFavorite);

		if (newFavorite) {
			// When highlighting, set removal time to 10 minutes after departure
			const departureRow = train.timeTableRows.find(
				(row) =>
					row.stationShortCode === stationCode && row.type === "DEPARTURE",
			);

			if (departureRow) {
				const departureTime = getDepartureDate(departureRow);
				const removeAfter = new Date(departureTime.getTime() + 10 * 60 * 1000); // 10 minutes after departure
				const journeyKey = `${train.trainNumber}-${stationCode}-${destinationCode}`;

				// Alerts are optional; a failure there must never stop the favorite
				// from being saved.
				let alertTarget: ReturnType<typeof buildAlertTarget> = null;
				try {
					alertTarget = buildAlertTarget(train, stationCode, destinationCode, {
						from: fromName,
						to: toName,
					});
				} catch (err) {
					console.warn("[useTrainFavorite] Failed to build alert target:", err);
				}

				setFavorite(train.trainNumber, {
					highlighted: true,
					removeAfter: removeAfter.toISOString(),
					journeyKey,
					track: departureRow.commercialTrack,
					...(alertTarget && { alertTarget }),
				})
					.then(() => {
						if (alertTarget) {
							void onFavoriteAdded(alertTarget, removeAfter.toISOString());
						}
					})
					.catch((err) => {
						console.warn(
							"[useTrainFavorite] Failed to save favorite, reverting:",
							err,
						);
						setIsFavorite(false);
					})
					.finally(forgetTap);
			}
		} else {
			// Read the saved target before the favorite is removed.
			const alertTarget = getFavoritesSync()[train.trainNumber]?.alertTarget;
			removeFavorite(train.trainNumber)
				.then(() => {
					if (alertTarget) void unsubscribeTrainAlerts(alertTarget);
				})
				.catch((err) => {
					console.warn(
						"[useTrainFavorite] Failed to remove favorite, reverting:",
						err,
					);
					setIsFavorite(true);
				})
				.finally(forgetTap);
		}
	}, [
		isFavorite,
		isStorageLoaded,
		train,
		stationCode,
		destinationCode,
		fromName,
		toName,
	]);

	return { isFavorite, toggleFavorite };
}
