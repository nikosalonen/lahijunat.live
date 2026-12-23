import { useEffect, useRef, useState } from "preact/hooks";
import { showToast } from "@/utils/toast";
import type { Train } from "../types";
import { takeNewArrivals } from "../utils/announcementArrivals";
import type { ActiveMessage } from "../utils/passengerInfo";
import { formatTime } from "../utils/trainUtils";
import { t } from "../utils/translations";

// How long a newly arrived announcement's icon pulses (two 0.8 s rings)
const ANNOUNCEMENT_PULSE_MS = 2000;
const TOAST_TEXT_MAX_LENGTH = 100;

const shortenForToast = (text: string) =>
	text.length > TOAST_TEXT_MAX_LENGTH
		? `${text.slice(0, TOAST_TEXT_MAX_LENGTH - 1).trimEnd()}…`
		: text;

/**
 * Draws attention to announcements that go live while the app is open:
 * `justArrived` stays true while the icon should pulse.
 */
export function useAnnouncementArrival({
	train,
	stationCode,
	messages,
	isFavorite,
}: {
	train: Train;
	stationCode: string;
	messages?: ActiveMessage[];
	/** Left out on the station board, which can't tell. */
	isFavorite?: boolean;
}) {
	// An announcement that goes live while the app is open, often only minutes
	// before departure, is easy to miss. Pulse the icon, and on a favorite
	// train also show a toast.
	const board = isFavorite === undefined ? "station" : "route";
	const [arrivedMessages, setArrivedMessages] = useState<ActiveMessage[]>([]);
	useEffect(() => {
		if (!messages || messages.length === 0) return;
		const arrivals = takeNewArrivals(messages, board);
		if (arrivals.length > 0) setArrivedMessages(arrivals);
	}, [messages, board]);

	useEffect(() => {
		if (arrivedMessages.length === 0) return;
		const timeout = setTimeout(
			() => setArrivedMessages([]),
			ANNOUNCEMENT_PULSE_MS,
		);
		return () => clearTimeout(timeout);
	}, [arrivedMessages]);

	// Favorite status loads after the first render, so the toast waits for it
	// instead of firing in the same effect that detects the arrival.
	const toastedArrivalsRef = useRef<ActiveMessage[] | null>(null);
	useEffect(() => {
		if (!isFavorite || arrivedMessages.length === 0) return;
		if (toastedArrivalsRef.current === arrivedMessages) return;
		toastedArrivalsRef.current = arrivedMessages;
		const departure = train.timeTableRows.find(
			(row) => row.stationShortCode === stationCode && row.type === "DEPARTURE",
		);
		const time = departure ? ` ${formatTime(departure.scheduledTime)}` : "";
		showToast(
			`${t("newAnnouncementNotification")}: ${train.commuterLineID ?? ""}${time} – ${shortenForToast(arrivedMessages[0].text)}`,
			"warning",
			8000,
		);
	}, [arrivedMessages, isFavorite, train, stationCode]);

	return { justArrived: arrivedMessages.length > 0 };
}
