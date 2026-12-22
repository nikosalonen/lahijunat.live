import { useCallback, useEffect, useMemo, useState } from "preact/hooks";
import { useLanguageChange } from "../hooks/useLanguageChange";
import { type LoadOptions, useLiveTrains } from "../hooks/useLiveTrains";
import {
	getMessageKey,
	usePassengerMessages,
} from "../hooks/usePassengerMessages";
import { usePinnedFavorites } from "../hooks/usePinnedFavorites";
import { useStationNames } from "../hooks/useStationNames";
import type { Station, TimeTableRow, Train } from "../types";
import { fetchTrains, getSavedTrains } from "../utils/api";
import {
	type BoardRowModel,
	buildBoardRow,
	getRouteDurations,
} from "../utils/boardRow";
import { isFavoriteFor } from "../utils/favorites";
import { hapticLight } from "../utils/haptics";
import { getAdaptiveRefreshInterval } from "../utils/refreshInterval";
import {
	DEPARTURE_REPORT_LIMIT_MS,
	getDepartureDate,
} from "../utils/trainUtils";
import { t } from "../utils/translations";
import BoardFrame from "./BoardFrame";
import { BoardRow } from "./BoardRow";

interface Props {
	stationCode: string;
	destinationCode: string;
	stations: Station[];
	/** A new value refreshes now. */
	refreshSignal: number;
	hideSlowTrains: boolean;
}

interface Entry {
	train: Train;
	row: BoardRowModel;
	departure: TimeTableRow;
	/** Live departure time in ms. */
	departsAt: number;
}

const TRAINS_PER_STEP = 15;
/**
 * How long past its time a train that has left may still be fading out. Longer
 * than the wait for its report, so that a train without one fades too.
 */
const FADE_LIMIT_MS = DEPARTURE_REPORT_LIMIT_MS + 10_000;

/** The trains from one station to another. Give it a `key` with the route. */
export default function RouteBoard({
	stationCode,
	destinationCode,
	stations,
	refreshSignal,
	hideSlowTrains,
}: Props) {
	useLanguageChange();
	const load = useCallback(
		({ isManual }: LoadOptions) =>
			fetchTrains(stationCode, destinationCode, { skipFreshCopy: isManual }),
		[stationCode, destinationCode],
	);
	const live = useLiveTrains({
		load,
		getInterval: getAdaptiveRefreshInterval,
		refreshSignal,
		getSaved: () => getSavedTrains(stationCode, destinationCode),
	});
	const { trains, now } = live;
	const { favorites, listRef } = usePinnedFavorites();
	const [shownCount, setShownCount] = useState(TRAINS_PER_STEP);

	const [openKey, setOpenKey] = useState<string | null>(null);
	const handleToggle = useCallback((key: string) => {
		setOpenKey((current) => (current === key ? null : key));
	}, []);
	useEffect(() => {
		if (openKey) hapticLight();
	}, [openKey]);

	// Rows that have faded out after their train left
	const [fadedKeys, setFadedKeys] = useState<ReadonlySet<string>>(new Set());
	const handleDepart = useCallback((key: string) => {
		setFadedKeys((keys) => (keys.has(key) ? keys : new Set(keys).add(key)));
	}, []);
	const handleReappear = useCallback((key: string) => {
		setFadedKeys((keys) => {
			if (!keys.has(key)) return keys;
			const next = new Set(keys);
			next.delete(key);
			return next;
		});
	}, []);

	const routeDurations = useMemo(
		() => getRouteDurations(trains, stationCode, destinationCode),
		[trains, stationCode, destinationCode],
	);
	const entries = useMemo(
		() =>
			trains.flatMap((train): Entry[] => {
				const departure = train.timeTableRows.find(
					({ stationShortCode, type }) =>
						stationShortCode === stationCode && type === "DEPARTURE",
				);
				if (!departure) return [];
				const departsAt = getDepartureDate(departure).getTime();
				const row = buildBoardRow(
					train,
					stationCode,
					destinationCode,
					now,
					routeDurations,
				);
				if (!row) return [];
				const isLongGone =
					row.departed && now.getTime() - departsAt > FADE_LIMIT_MS;
				return isLongGone ? [] : [{ train, row, departure, departsAt }];
			}),
		[trains, now, stationCode, destinationCode, routeDurations],
	);

	// A faded row is off the board, so it can't tell that its train came back
	useEffect(() => {
		for (const { row } of entries) {
			if (!row.departed && fadedKeys.has(row.key)) handleReappear(row.key);
		}
	}, [entries, fadedKeys, handleReappear]);

	const isFavorite = ({ train, departure }: Entry) =>
		isFavoriteFor(favorites[train.trainNumber], departure);
	// A hidden row can't tell about track changes and announcements, so a
	// favorite is always shown
	const isHidden = (entry: Entry) =>
		hideSlowTrains && entry.row.speed === "slow" && !isFavorite(entry);
	const visible = entries
		.filter((entry) => !fadedKeys.has(entry.row.key) && !isHidden(entry))
		.sort(
			(a, b) =>
				Number(isFavorite(b)) - Number(isFavorite(a)) ||
				a.departsAt - b.departsAt,
		);
	const hiddenSlowCount = entries.filter(
		(entry) => isHidden(entry) && !entry.row.departed,
	).length;
	const shown = visible.slice(0, shownCount);

	const { general, perTrain } = usePassengerMessages({
		stationCodes: [stationCode, destinationCode],
		trains: shown.map(({ train }) => train),
		hasTrains: entries.some(({ row }) => !fadedKeys.has(row.key)),
		stations,
		now,
		// Requests share a few slots, so notices wait until the trains are here
		isPageVisible: live.isPageVisible && live.status === "ready",
	});

	// Per refresh, not per second, so that a failed load of the names is tried
	// again with the next trains
	const finalStops = useMemo(
		() =>
			trains.flatMap(
				(train) =>
					buildBoardRow(train, stationCode, destinationCode, new Date())
						?.finalStop ?? [],
			),
		[trains, stationCode, destinationCode],
	);
	const getStationName = useStationNames(stations, finalStops);
	const findName = (code: string) =>
		stations.find(({ shortCode }) => shortCode === code)?.name;

	// Not judged by `trains`: they include trains that have already left
	const isEmpty =
		live.status === "ready" &&
		!live.isOld &&
		live.isRecent &&
		visible.length === 0 &&
		hiddenSlowCount === 0;

	return (
		<div ref={listRef}>
			<BoardFrame
				live={live}
				notices={general}
				hasMore={visible.length > shown.length}
				onShowMore={() => setShownCount((count) => count + TRAINS_PER_STEP)}
				hiddenSlowCount={hiddenSlowCount}
				hasRows={shown.length > 0}
			>
				{shown.map(({ train, row }) => (
					<BoardRow
						key={row.key}
						row={row}
						train={train}
						stationCode={stationCode}
						destinationCode={destinationCode}
						finalStopName={getStationName(row.finalStop)}
						messages={perTrain.get(getMessageKey(train))}
						isOpen={row.key === openKey}
						onToggle={handleToggle}
						onDepart={handleDepart}
						onReappear={handleReappear}
						fromName={findName(stationCode)}
						toName={findName(destinationCode)}
					/>
				))}
			</BoardFrame>
			{/* Always rendered, so a screen reader notices when the text is added */}
			<p
				role="status"
				data-testid="no-trains"
				class={
					isEmpty ? "bg-board px-4 py-10 text-center text-board-dim" : undefined
				}
			>
				{isEmpty && t("noTrainsInWindow")}
			</p>
		</div>
	);
}
