import { useEffect, useMemo, useState } from "preact/hooks";
import type { Station, Train } from "../types";
import { fetchActivePassengerMessages } from "../utils/api";
import { helsinkiParts } from "../utils/helsinkiTime";
import { getCurrentLanguage } from "../utils/language";
import {
	type PassengerInformationMessage,
	partitionActiveMessages,
	trainMessageKey,
} from "../utils/passengerInfo";
import { getLocalizedStationName } from "../utils/stationNames";
import { useStationNames } from "./useStationNames";

const POLL_MS = 60_000;
// Notices change on a scale of hours when nothing runs
const IDLE_POLL_MS = 5 * 60_000;

/**
 * The day the train leaves its first station. Its messages carry this date, also
 * when the train reaches the reader's station after midnight.
 */
const getOriginDate = (train: Train) =>
	helsinkiParts(
		new Date(train.originDepartureTime ?? train.timeTableRows[0].scheduledTime),
	).date;

/** The key of the train's own messages in `perTrain`. */
export const getMessageKey = (train: Train) =>
	trainMessageKey(train.trainNumber, getOriginDate(train));

/** Loads the passenger messages for the given stations and the shown trains. */
export function usePassengerMessages({
	stationCodes,
	trains,
	stations,
	now,
	isPageVisible,
}: {
	stationCodes: string[];
	/** The trains on screen. */
	trains: Train[];
	stations: Station[];
	now: Date;
	isPageVisible: boolean;
}) {
	const [messages, setMessages] = useState<PassengerInformationMessage[]>([]);

	const { trainKeys, dates } = useMemo(
		() => ({
			trainKeys: new Set(trains.map(getMessageKey)),
			dates: [...new Set(trains.map(getOriginDate))].sort(),
		}),
		[trains],
	);
	const hasNoTrains = trains.length === 0;

	// As text, so that a new array with the same content does not load again
	const stationList = stationCodes.join(",");
	const dateList = dates.join(",");

	useEffect(() => {
		if (!isPageVisible) return;
		let cancelled = false;
		let timeoutId: ReturnType<typeof setTimeout> | undefined;

		const loadMessages = async () => {
			const codes = stationList.split(",");
			try {
				const [general, perTrain] = await Promise.all([
					fetchActivePassengerMessages({
						stationCodes: codes,
						generalOnly: true,
					}),
					dateList
						? fetchActivePassengerMessages({
								stationCodes: codes,
								departureDates: dateList.split(","),
							})
						: [],
				]);
				// A message found by both requests is dropped by its id later on
				if (!cancelled) setMessages([...general, ...perTrain]);
			} catch (error) {
				if (!cancelled) {
					console.error(
						"[usePassengerMessages] Passenger info load failed:",
						error,
					);
				}
			}
		};

		// A timeout after each load, not an interval, so slow loads can't overlap
		// and finish out of order
		const poll = async () => {
			await loadMessages();
			if (!cancelled) {
				timeoutId = setTimeout(poll, hasNoTrains ? IDLE_POLL_MS : POLL_MS);
			}
		};
		void poll();

		return () => {
			cancelled = true;
			clearTimeout(timeoutId);
		};
	}, [stationList, dateList, isPageVisible, hasNoTrains]);

	const messageStations = useMemo(
		() => messages.flatMap((message) => message.stations),
		[messages],
	);
	const getStationName = useStationNames(stations, messageStations);

	const language = getCurrentLanguage();
	return useMemo(
		() =>
			partitionActiveMessages(
				messages,
				now,
				language,
				trainKeys,
				(code) => getLocalizedStationName(getStationName(code), code),
				// With nothing to show, a closure notice is the whole story: keep it
				// visible even outside the hours the station screens would show it
				{ ignoreDeliveryWindow: hasNoTrains },
			),
		[messages, now, language, trainKeys, getStationName, hasNoTrains],
	);
}
