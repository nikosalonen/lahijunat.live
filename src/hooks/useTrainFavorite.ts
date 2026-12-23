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
import { getRemoveAfter, isFavoriteFor } from "../utils/favorites";
import { hapticImpact } from "../utils/haptics";
import { showToast } from "../utils/toast";
import { hasDeparted } from "../utils/trainUtils";
import { t } from "../utils/translations";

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
		// Sync read from the cache
		const favorite = getFavoritesSync()[train.trainNumber];
		const departureIndex = train.timeTableRows.findIndex(
			(row) => row.stationShortCode === stationCode && row.type === "DEPARTURE",
		);
		const departureRow = train.timeTableRows[departureIndex];

		if (!departureRow || !isFavoriteFor(favorite, departureRow)) {
			if (tappedWhileLoadingRef.current !== train.trainNumber) {
				setIsFavorite(false);
			}
			return;
		}

		// From the latest departure time, because the saved one is too early for a
		// train that has been delayed since
		const removeAfter = getRemoveAfter(departureRow);
		if (
			removeAfter < now &&
			hasDeparted(train.timeTableRows.slice(departureIndex), now.getTime())
		) {
			removeFavorite(train.trainNumber).catch((err) => {
				console.warn(
					"[useTrainFavorite] Failed to remove expired favorite:",
					err,
				);
			});
			setIsFavorite(false);
			return;
		}
		setIsFavorite(true);

		// Keep the saved expiry in sync when the departure moves by over a minute
		if (
			favorite.removeAfter &&
			Math.abs(removeAfter.getTime() - Date.parse(favorite.removeAfter)) >
				60_000
		) {
			updateFavorite(train.trainNumber, {
				removeAfter: removeAfter.toISOString(),
			}).catch((err) => {
				console.warn(
					"[useTrainFavorite] Failed to update favorite removeAfter:",
					err,
				);
			});
		}

		if (favorite.track && departureRow.commercialTrack !== favorite.track) {
			// Track has changed, update the stored track
			updateFavorite(train.trainNumber, {
				track: departureRow.commercialTrack,
				trackChanged: true,
			}).catch((err) => {
				console.warn("[useTrainFavorite] Failed to update track change:", err);
			});
		} else if (!favorite.track) {
			// First time storing track
			updateFavorite(train.trainNumber, {
				track: departureRow.commercialTrack,
			}).catch((err) => {
				console.warn("[useTrainFavorite] Failed to update track info:", err);
			});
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
			const departureRow = train.timeTableRows.find(
				(row) =>
					row.stationShortCode === stationCode && row.type === "DEPARTURE",
			);

			if (departureRow) {
				const removeAfter = getRemoveAfter(departureRow);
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
						showToast(t("favoriteFailed"), "warning");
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
					showToast(t("favoriteFailed"), "warning");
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
