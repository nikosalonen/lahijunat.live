import { memo } from "preact/compat";
import {
	useCallback,
	useEffect,
	useMemo,
	useRef,
	useState,
} from "preact/hooks";
import { useAnnouncementArrival } from "../hooks/useAnnouncementArrival";
import { useLanguageChange } from "../hooks/useLanguageChange";
import { useLiveTrains } from "../hooks/useLiveTrains";
import {
	getMessageKey,
	usePassengerMessages,
} from "../hooks/usePassengerMessages";
import { useStationNames } from "../hooks/useStationNames";
import { useTrackChange } from "../hooks/useTrackChange";
import type { Station, Train } from "../types";
import { fetchStationDepartures, getSavedDepartures } from "../utils/api";
import {
	type BoardRowModel,
	buildBoardRow,
	getFinalStop,
} from "../utils/boardRow";
import { hapticSelection } from "../utils/haptics";
import type { ActiveMessage } from "../utils/passengerInfo";
import { STATION_BATCH } from "../utils/stationDepartures";
import { getLocalizedStationName } from "../utils/stationNames";
import { buildRoutePath } from "../utils/stationRoute";
import { showToast } from "../utils/toast";
import { t } from "../utils/translations";
import BoardFrame from "./BoardFrame";
import {
	areRowPropsEqual,
	BoardRowCells,
	boardRowLabel,
	FOCUS_RING,
	STATION_ROW_HEIGHT,
} from "./BoardRow";

interface Props {
	stationCode: string;
	stations: Station[];
	/** A new value refreshes now. */
	refreshSignal: number;
	/** Called with the final stop of the train the reader taps. */
	onSelectDestination: (code: string) => void;
}

interface StationRowProps {
	row: BoardRowModel;
	train: Train;
	stationCode: string;
	/** Finnish name of `row.finalStop`. */
	finalStopName: string;
	/** The train's own announcements, most urgent first. */
	messages?: ActiveMessage[];
	/** False when the train's final stop has no route page from here. */
	hasRoutePage: boolean;
	onSelectDestination: (code: string) => void;
}

/** How many departures the board asks for, and what came of it. */
interface Step {
	limit: number;
	/** "failed" also when only a saved copy came back. */
	state: "pending" | "answered" | "failed";
}

// Browsers reuse an answer from Digitraffic for 30 seconds, so asking sooner
// gives nothing new, however soon a train leaves
const getInterval = () => 30_000;

/** One departure. Leads to the route page of the train's final stop. */
const StationRow = memo(
	function StationRow({
		row,
		train,
		stationCode,
		finalStopName,
		messages = [],
		hasRoutePage,
		onSelectDestination,
	}: StationRowProps) {
		useLanguageChange();
		const { previousTrack } = useTrackChange({
			// The same key as on the route board, so both know about a change
			journeyKey: `${train.trainNumber}-${stationCode}-${row.scheduledTime}`,
			track: row.track,
			line: row.line,
			isFavorite: false,
		});
		const { justArrived } = useAnnouncementArrival({
			train,
			stationCode,
			messages,
			isFavorite: false,
		});

		const handleClick = (event: MouseEvent) => {
			// Opening the page in a new tab or window is left to the browser
			const isPlainClick =
				event.button === 0 &&
				!event.metaKey &&
				!event.ctrlKey &&
				!event.shiftKey &&
				!event.altKey;
			if (!isPlainClick) return;
			event.preventDefault();
			hapticSelection();
			onSelectDestination(row.finalStop);
		};

		const hasMessages = messages.length > 0;
		const label = (
			<span class="sr-only">
				{boardRowLabel(
					row,
					getLocalizedStationName(finalStopName, row.finalStop),
					{ previousTrack, hasMessages },
				)}
			</span>
		);

		return (
			<li
				class={`relative grid border-t border-board-line ${STATION_ROW_HEIGHT}`}
			>
				<BoardRowCells
					row={row}
					finalStopName={finalStopName}
					previousTrack={previousTrack}
					isFavorite={false}
					hasMessages={hasMessages}
					justArrived={justArrived}
				/>
				{hasRoutePage ? (
					<a
						href={buildRoutePath(stationCode, row.finalStop)}
						class={`absolute inset-0 focus-visible:-outline-offset-2 ${FOCUS_RING}`}
						onClick={handleClick}
					>
						{label}
					</a>
				) : (
					label
				)}
			</li>
		);
	},
	areRowPropsEqual<StationRowProps>,
);

/** Every departure from one station. Give it a `key` with the station. */
export default function StationBoard({
	stationCode,
	stations,
	refreshSignal,
	onSelectDestination,
}: Props) {
	useLanguageChange();
	const [saved] = useState(() => getSavedDepartures(stationCode));
	const [{ limit, state }, setStep] = useState<Step>({
		// Asking for fewer would shorten a list that the reader has made longer
		limit: saved?.limit ?? STATION_BATCH,
		state: "pending",
	});
	const load = useCallback(async () => {
		const setState = (next: Step["state"]) =>
			setStep((step) =>
				// A later refresh can't undo an answer, and a late answer to a
				// smaller request says nothing about this one
				step.limit === limit && step.state !== "answered"
					? { limit, state: next }
					: step,
			);

		setState("pending");
		try {
			const result = await fetchStationDepartures(stationCode, limit);
			setState(result.isFallback ? "failed" : "answered");
			return result;
		} catch (error) {
			setState("failed");
			throw error;
		}
	}, [stationCode, limit]);
	const live = useLiveTrains({
		load,
		getInterval,
		refreshSignal,
		getSaved: () => saved,
	});

	// Every refresh asks for the whole list again, so the list only grows after
	// the server has answered. Taps without a connection must not add up.
	const isMoreAskedRef = useRef(false);
	const handleShowMore = () => {
		if (state === "answered") {
			isMoreAskedRef.current = true;
			setStep({ limit: limit + STATION_BATCH, state: "pending" });
		} else {
			void live.refresh();
		}
	};
	// The shown trains stay, so without this the tap would seem to do nothing.
	// After a failure the next tap is a refresh, which tells about its own.
	useEffect(() => {
		if (state === "pending" || !isMoreAskedRef.current) return;
		isMoreAskedRef.current = false;
		if (state === "failed") showToast(t("refreshFailed"), "warning");
	}, [state]);
	const { trains, now } = live;

	const entries = trains.flatMap((train) => {
		const row = buildBoardRow(train, stationCode, null, now);
		return row && !row.departed ? [{ train, row }] : [];
	});

	const { general, perTrain } = usePassengerMessages({
		stationCodes: [stationCode],
		trains: entries.map(({ train }) => train),
		hasTrains: entries.length > 0,
		stations,
		now,
		// Requests share a few slots, so notices wait until the trains are here
		isPageVisible: live.isPageVisible && live.status === "ready",
	});

	// Per refresh, not per second, so that a failed load of the names is tried
	// again with the next trains
	const finalStops = useMemo(
		() =>
			trains.flatMap(({ timeTableRows }) => getFinalStop(timeTableRows) ?? []),
		[trains],
	);
	const getStationName = useStationNames(stations, finalStops);

	const hasRoutePage = (finalStop: string) =>
		finalStop !== stationCode &&
		stations.some(({ shortCode }) => shortCode === finalStop);

	return (
		<BoardFrame
			live={live}
			notices={general}
			hasMore={live.isFull}
			onShowMore={handleShowMore}
			isLoadingMore={state === "pending"}
			hasRows={entries.length > 0}
			emptyText={t("noDeparturesInWindow")}
			hasSecondLine={false}
		>
			{entries.map(({ train, row }) => (
				<StationRow
					key={row.key}
					row={row}
					train={train}
					stationCode={stationCode}
					finalStopName={getStationName(row.finalStop)}
					messages={perTrain.get(getMessageKey(train))}
					hasRoutePage={hasRoutePage(row.finalStop)}
					onSelectDestination={onSelectDestination}
				/>
			))}
		</BoardFrame>
	);
}
