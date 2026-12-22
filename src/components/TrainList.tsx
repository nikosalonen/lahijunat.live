/** @format */

import { memo } from "preact/compat";
import {
	useCallback,
	useEffect,
	useLayoutEffect,
	useMemo,
	useRef,
	useState,
} from "preact/hooks";
import { getFavoritesSync, initStorage } from "@/utils/storage";
import { useLanguageChange } from "../hooks/useLanguageChange";
import { useLiveTrains } from "../hooks/useLiveTrains";
import type { Station, Train } from "../types";
import {
	fetchActivePassengerMessages,
	fetchAllStationNames,
	fetchTrains,
} from "../utils/api";
import { hapticLight } from "../utils/haptics";
import { helsinkiParts } from "../utils/helsinkiTime";
import { getCurrentLanguage } from "../utils/language";
import {
	type ActiveMessage,
	type PassengerInformationMessage,
	partitionActiveMessages,
	trainMessageKey,
} from "../utils/passengerInfo";
import { getAdaptiveRefreshInterval } from "../utils/refreshInterval";
import { getLocalizedStationName } from "../utils/stationNames";
import { classifyDuration, getDepartureDate } from "../utils/trainUtils";
import { t } from "../utils/translations";
import ErrorState from "./ErrorState";
import LinearProgress from "./LinearProgress";
import PassengerInfoBanner from "./PassengerInfoBanner";
import ProgressCircle from "./ProgressCircle";
import TrainCard from "./TrainCard";
import TrainListSkeleton from "./TrainListSkeleton";

interface Props {
	stationCode: string;
	destinationCode: string;
	stations: Station[];
}

const MemoizedTrainCard = memo(TrainCard);
const INITIAL_TRAIN_COUNT = 15;
const DEPARTED_GRACE_MINUTES = -2; // How long to keep showing a train after departure

// Notices change on a scale of hours when nothing runs; poll them gently then
const NOTICE_POLL_MS = 60_000;
const NOTICE_POLL_IDLE_MS = 5 * 60_000;

export default function TrainList({
	stationCode,
	destinationCode,
	stations,
}: Props) {
	const languageVersion = useLanguageChange();
	const load = useCallback(
		() => fetchTrains(stationCode, destinationCode),
		[stationCode, destinationCode],
	);
	const {
		trains,
		now: currentTime,
		status,
		error,
		refreshStartedAt,
		intervalMs,
		isPageVisible,
		refresh,
	} = useLiveTrains({
		load,
		getInterval: getAdaptiveRefreshInterval,
		refreshSignal: 0,
	});
	const [displayedTrainCount, setDisplayedTrainCount] =
		useState(INITIAL_TRAIN_COUNT);
	const [departedTrains, setDepartedTrains] = useState<Set<string>>(new Set());
	const [hideSlowTrains, setHideSlowTrains] = useState(() => {
		try {
			if (typeof localStorage === "undefined") {
				return false;
			}
			return localStorage.getItem("hideSlowTrains") === "true";
		} catch {
			return false;
		}
	});
	// Track favorites version to trigger re-sort when favorites change
	const [favoritesVersion, setFavoritesVersion] = useState(0);

	// FLIP animation refs
	const listContainerRef = useRef<HTMLDivElement>(null);
	const cardPositionsRef = useRef<Map<string, DOMRect>>(new Map());
	const isAnimatingRef = useRef(false);

	// Initialize storage on mount and trigger re-sort after cache is populated
	useEffect(() => {
		let isMounted = true;
		initStorage()
			.then(() => {
				if (isMounted) {
					setFavoritesVersion((prev) => prev + 1);
				}
			})
			.catch((err) => {
				console.warn("[TrainList] Storage initialization failed:", err);
			});
		return () => {
			isMounted = false;
		};
	}, []);

	// Capture card positions before favorites change triggers re-render
	const captureCardPositions = useCallback(() => {
		if (!listContainerRef.current) return;
		const cards =
			listContainerRef.current.querySelectorAll("[data-journey-key]");
		const positions = new Map<string, DOMRect>();
		cards.forEach((card) => {
			const key = card.getAttribute("data-journey-key");
			if (key) {
				positions.set(key, card.getBoundingClientRect());
			}
		});
		cardPositionsRef.current = positions;
	}, []);

	// Listen for favorites changes
	useEffect(() => {
		const handler = () => {
			// Capture positions BEFORE the state update causes re-render
			captureCardPositions();
			setFavoritesVersion((v) => v + 1);
		};
		window.addEventListener("favorites-changed", handler);
		return () => window.removeEventListener("favorites-changed", handler);
	}, [captureCardPositions]);

	// FLIP animation: after render, animate cards from old to new positions
	useLayoutEffect(() => {
		if (
			favoritesVersion === 0 ||
			!listContainerRef.current ||
			isAnimatingRef.current
		)
			return;

		const oldPositions = cardPositionsRef.current;
		if (oldPositions.size === 0) return;

		const cards =
			listContainerRef.current.querySelectorAll("[data-journey-key]");
		const animations: Animation[] = [];

		cards.forEach((card) => {
			const key = card.getAttribute("data-journey-key");
			if (!key) return;

			const oldRect = oldPositions.get(key);
			if (!oldRect) return;

			const newRect = card.getBoundingClientRect();
			const deltaY = oldRect.top - newRect.top;

			// Only animate if there's a significant position change
			if (Math.abs(deltaY) > 5) {
				isAnimatingRef.current = true;
				const animation = card.animate(
					[
						{ transform: `translateY(${deltaY}px)` },
						{ transform: "translateY(0)" },
					],
					{
						duration: 300,
						easing: "ease-out",
					},
				);
				animations.push(animation);
			}
		});

		// Clear old positions and reset animating flag when all animations complete
		// Use .finally() to ensure flag is reset even if animations reject
		if (animations.length > 0) {
			Promise.all(animations.map((a) => a.finished)).finally(() => {
				isAnimatingRef.current = false;
			});
		}

		cardPositionsRef.current = new Map();
	}, [favoritesVersion]);

	// Reset displayed count and departed trains when stations change
	useEffect(() => {
		setDisplayedTrainCount(INITIAL_TRAIN_COUNT);
		setDepartedTrains(new Set());
	}, [stationCode, destinationCode]);

	const handleTrainDeparted = useCallback((journeyKey: string) => {
		setDepartedTrains((prev) => new Set([...prev, journeyKey]));
	}, []);

	const handleTrainReappear = useCallback((journeyKey: string) => {
		setDepartedTrains((prev) => {
			const next = new Set(prev);
			next.delete(journeyKey);
			return next;
		});
	}, []);

	const toggleHideSlowTrains = useCallback(() => {
		setHideSlowTrains((prev) => {
			const newValue = !prev;
			try {
				localStorage.setItem("hideSlowTrains", String(newValue));
			} catch {
				// Ignore localStorage errors
			}
			hapticLight();
			return newValue;
		});
	}, []);

	useEffect(() => {
		if (!trains.length) {
			return;
		}

		setDepartedTrains((prev) => {
			let updated: Set<string> | undefined;

			for (const train of trains) {
				const journeyKey = `${train.trainNumber}-${stationCode}-${destinationCode}`;
				if (!train.isDeparted && prev.has(journeyKey)) {
					if (!updated) {
						updated = new Set(prev);
					}
					updated.delete(journeyKey);
				}
			}

			return updated ?? prev;
		});
	}, [trains, stationCode, destinationCode]);

	if (status === "loading") {
		return <TrainListSkeleton />;
	}

	if (error) {
		return (
			<div class="max-w-4xl mx-auto">
				<ErrorState
					type={error.type}
					message={error.message}
					serviceStatus={error.serviceStatus}
					onRetry={refresh}
					className="min-h-[300px] flex items-center justify-center"
				/>
			</div>
		);
	}

	const fromStation = stations.find((s) => s.shortCode === stationCode);
	const toStation = stations.find((s) => s.shortCode === destinationCode);

	// The median every fast/slow label is measured against. Number.isFinite
	// drops both the nulls below and a NaN from an unparseable scheduledTime,
	// which would otherwise land on the median and turn the label off for the
	// whole route.
	const allTrainDurations = useMemo(() => {
		return trains
			.map((train) => {
				const departureRow = train.timeTableRows.find(
					(row) =>
						row.stationShortCode === stationCode && row.type === "DEPARTURE",
				);
				const arrivalRow = train.timeTableRows.find(
					(row) =>
						row.stationShortCode === destinationCode && row.type === "ARRIVAL",
				);

				if (!departureRow || !arrivalRow) return null;

				// Use scheduled times for duration comparison (route speed),
				// not live estimates which include delays
				const arrivalTime = arrivalRow.scheduledTime;
				const departureTime = departureRow.scheduledTime;

				return Math.round(
					(new Date(arrivalTime).getTime() -
						new Date(departureTime).getTime()) /
						(1000 * 60),
				);
			})
			.filter((duration): duration is number => Number.isFinite(duration))
			.sort((a, b) => a - b);
	}, [trains, stationCode, destinationCode]);

	const getDurationSpeedType = useCallback(
		(durationMinutes: number) =>
			classifyDuration(durationMinutes, allTrainDurations),
		[allTrainDurations],
	);

	// Whether the "hide slow trains" filter should hide this one. Uses the same
	// classifier and the same scheduled-time input as the duration colouring in
	// TrainCard, so the filter and the colour cannot disagree about a train.
	const isTrainSlow = useCallback(
		(train: Train) => {
			const departureRow = train.timeTableRows.find(
				(row) =>
					row.stationShortCode === stationCode && row.type === "DEPARTURE",
			);
			const arrivalRow = train.timeTableRows.find(
				(row) =>
					row.stationShortCode === destinationCode && row.type === "ARRIVAL",
			);

			if (!departureRow || !arrivalRow) return false;

			// Use scheduled times to judge route speed, not live estimates,
			// which include delays
			const durationMinutes = Math.round(
				(new Date(arrivalRow.scheduledTime).getTime() -
					new Date(departureRow.scheduledTime).getTime()) /
					(1000 * 60),
			);

			return classifyDuration(durationMinutes, allTrainDurations) === "slow";
		},
		[allTrainDurations, stationCode, destinationCode],
	);

	// Check if there are any slow trains to show the filter option
	const hasSlowTrains = useMemo(() => {
		if (allTrainDurations.length < 2) return false;
		return trains.some((train) => isTrainSlow(train));
	}, [trains, isTrainSlow, allTrainDurations.length]);

	// Filter trains first, then slice for display
	// Note: slow trains are kept in list but animated out, not filtered
	const filteredTrains = trains.filter((train) => {
		// Ensure train has valid departure row for selected station
		const hasDepartureRow = train.timeTableRows.some(
			(row) => row.stationShortCode === stationCode && row.type === "DEPARTURE",
		);
		if (!hasDepartureRow) return false;

		const journeyKey = `${train.trainNumber}-${stationCode}-${destinationCode}`;
		// Hide trains that have been faded out via transitionend
		if (departedTrains.has(journeyKey)) return false;

		// Don't filter slow trains here - they'll be animated instead

		// If API-derived departure says it's departed, apply grace window
		if (train.isDeparted) {
			const departedAt = train.departedAt
				? new Date(train.departedAt).getTime()
				: undefined;
			if (departedAt) {
				const diffMinutes = (currentTime.getTime() - departedAt) / (1000 * 60);
				const graceMinutes = Math.abs(DEPARTED_GRACE_MINUTES);
				return diffMinutes <= graceMinutes;
			}
			// No timestamp? Keep it for a single cycle until UI fades it
			return true;
		}

		return true;
	});

	// Sort trains with favorites pinned to top
	const sortedTrains = useMemo(() => {
		const favorites = getFavoritesSync();

		return [...filteredTrains].sort((a, b) => {
			const aFav = !!favorites[a.trainNumber]?.highlighted;
			const bFav = !!favorites[b.trainNumber]?.highlighted;

			// Favorites come first
			if (aFav && !bFav) return -1;
			if (!aFav && bFav) return 1;

			// Within same group, sort by departure time
			const aDepartureRow = a.timeTableRows.find(
				(row) =>
					row.stationShortCode === stationCode && row.type === "DEPARTURE",
			);
			const bDepartureRow = b.timeTableRows.find(
				(row) =>
					row.stationShortCode === stationCode && row.type === "DEPARTURE",
			);

			if (!aDepartureRow || !bDepartureRow) return 0;

			const aTime = getDepartureDate(aDepartureRow).getTime();
			const bTime = getDepartureDate(bDepartureRow).getTime();

			return aTime - bTime;
		});
	}, [filteredTrains, stationCode, favoritesVersion]);

	const displayedTrains = useMemo(
		() => sortedTrains.slice(0, displayedTrainCount),
		[sortedTrains, displayedTrainCount],
	);
	const hasMoreTrains = sortedTrains.length > displayedTrainCount;

	// --- Passenger information messages ----------------------------------------
	const [rawPassengerMessages, setRawPassengerMessages] = useState<
		PassengerInformationMessage[]
	>([]);

	// Announcements can reference stations outside the commuter-filtered
	// station list (e.g. long-distance stations); lazily load the full-network
	// name map so they don't render as bare short codes.
	const [allStationNames, setAllStationNames] = useState<Map<
		string,
		string
	> | null>(null);

	useEffect(() => {
		if (allStationNames) return;
		if (!rawPassengerMessages.some((msg) => msg.stations.length > 0)) return;
		let cancelled = false;
		fetchAllStationNames()
			.then((map) => {
				if (!cancelled) setAllStationNames(map);
			})
			.catch(() => {
				// Resolver falls back to short codes; retried on next message update
			});
		return () => {
			cancelled = true;
		};
	}, [rawPassengerMessages, allStationNames]);

	// Set of `${trainNumber}_${originDate}` keys for currently-displayed trains.
	// Uses the train's true first-origin departure time captured in api.ts
	// before timeTableRows is sliced to the selected station; this is the date
	// the passenger-information API keys train-specific messages by, and
	// matches the train's "service date" even for midnight-crossing services.
	const { displayedTrainKeys, uniqueDepartureDates } = useMemo(() => {
		const keys = new Set<string>();
		const dates = new Set<string>();
		for (const train of displayedTrains) {
			const originTime =
				train.originDepartureTime ?? train.timeTableRows[0]?.scheduledTime;
			if (!originTime) continue;
			const helsinki = helsinkiParts(new Date(originTime));
			dates.add(helsinki.date);
			keys.add(trainMessageKey(train.trainNumber, helsinki.date));
		}
		return {
			displayedTrainKeys: keys,
			uniqueDepartureDates: Array.from(dates).sort(),
		};
	}, [displayedTrains]);

	const uniqueDatesKey = uniqueDepartureDates.join(",");

	const hasNoTrains = !trains.length;

	useEffect(() => {
		if (!stationCode || !destinationCode) return;
		if (!isPageVisible) return;
		let cancelled = false;
		let timeoutId: ReturnType<typeof setTimeout> | undefined;
		const dates = uniqueDatesKey ? uniqueDatesKey.split(",") : [];

		async function loadMessages() {
			try {
				const [general, perTrain] = await Promise.all([
					fetchActivePassengerMessages({
						stationCodes: [stationCode, destinationCode],
						generalOnly: true,
					}),
					dates.length > 0
						? fetchActivePassengerMessages({
								stationCodes: [stationCode, destinationCode],
								departureDates: dates,
							})
						: Promise.resolve([] as PassengerInformationMessage[]),
				]);
				if (cancelled) return;
				const merged = new Map<string, PassengerInformationMessage>();
				for (const m of general) merged.set(m.id, m);
				for (const m of perTrain) if (!merged.has(m.id)) merged.set(m.id, m);
				setRawPassengerMessages(Array.from(merged.values()));
			} catch (error) {
				if (!cancelled) {
					console.error("[TrainList] Passenger info load failed:", error);
				}
			}
		}

		// setTimeout loop (not setInterval) so slow fetches can't overlap and
		// resolve out of order under tab throttling or network congestion.
		const tick = async () => {
			await loadMessages();
			if (!cancelled) {
				timeoutId = setTimeout(
					tick,
					hasNoTrains ? NOTICE_POLL_IDLE_MS : NOTICE_POLL_MS,
				);
			}
		};
		void tick();

		return () => {
			cancelled = true;
			if (timeoutId) clearTimeout(timeoutId);
		};
	}, [
		stationCode,
		destinationCode,
		uniqueDatesKey,
		isPageVisible,
		hasNoTrains,
	]);

	const stationsByCode = useMemo(() => {
		const map = new Map<string, Station>();
		for (const s of stations) map.set(s.shortCode, s);
		return map;
	}, [stations]);

	const { generalMessages, perTrainMessages } = useMemo(() => {
		const lang = getCurrentLanguage();
		const resolveStationName = (code: string) => {
			const station = stationsByCode.get(code);
			if (station) {
				return getLocalizedStationName(station.name, station.shortCode) || code;
			}
			const fullNetworkName = allStationNames?.get(code);
			return fullNetworkName
				? getLocalizedStationName(fullNetworkName, code)
				: code;
		};
		const { general, perTrain } = partitionActiveMessages(
			rawPassengerMessages,
			currentTime,
			lang,
			displayedTrainKeys,
			resolveStationName,
			// With nothing to show, a closure notice is the whole story: keep it
			// visible even outside the hours the station screens would show it
			{ ignoreDeliveryWindow: hasNoTrains },
		);
		return { generalMessages: general, perTrainMessages: perTrain };
	}, [
		rawPassengerMessages,
		hasNoTrains,
		currentTime,
		languageVersion,
		displayedTrainKeys,
		stationsByCode,
		allStationNames,
	]);

	const refreshProgress = useMemo(() => {
		const interval = Math.max(intervalMs, 1);
		const elapsed = currentTime.getTime() - refreshStartedAt;
		const remaining = 100 - (elapsed / interval) * 100;
		return Math.max(0, Math.min(100, remaining));
	}, [currentTime, refreshStartedAt, intervalMs]);

	return (
		<div>
			<div class="max-w-4xl mx-auto space-y-6 px-2 sm:px-4">
				{/* The route is already in the page's h1, so it is not shown again.
				    This hidden heading still lets screen-reader users jump past the
				    station picker straight to the departures. */}
				<h2 class="sr-only">{t("departingTrains")}</h2>
				{/* Desktop filter toggle and refresh progress */}
				{(hasSlowTrains || !hasNoTrains) && (
					<div class="hidden sm:flex items-center justify-end gap-4">
						{hasSlowTrains && (
							<label class="flex items-center gap-2 cursor-pointer select-none">
								<input
									type="checkbox"
									checked={hideSlowTrains}
									onChange={toggleHideSlowTrains}
									class="checkbox checkbox-sm checkbox-primary"
								/>
								<span class="text-sm text-gray-600 dark:text-gray-400">
									{t("hideSlowTrains")}
								</span>
							</label>
						)}
						{!hasNoTrains && (
							<ProgressCircle progress={refreshProgress} size="w-8 h-8" />
						)}
					</div>
				)}

				{/* Mobile horizontal progress bar and filter toggle. Both are
				    thin, so an invisible `after` layer makes each tap area 44 px
				    tall. */}
				{!hasNoTrains && (
					<div class="sm:hidden w-full mb-4 flex items-center gap-3">
						<button
							type="button"
							onClick={() => void refresh()}
							class="relative after:absolute after:inset-x-0 after:-inset-y-[19px] flex-grow cursor-pointer bg-transparent border-0 p-0 text-left touch-manipulation"
							aria-label={t("tapToRefresh")}
						>
							<LinearProgress
								progress={refreshProgress}
								heightClass="h-1.5"
								widthClass="w-full"
								direction="rtl"
							/>
						</button>
						{hasSlowTrains && (
							<label class="relative after:absolute after:-inset-x-1.5 after:-inset-y-3.5 flex items-center gap-1.5 cursor-pointer select-none flex-shrink-0 text-xs text-gray-600 dark:text-gray-400">
								<input
									type="checkbox"
									checked={hideSlowTrains}
									onChange={toggleHideSlowTrains}
									class="checkbox checkbox-xs checkbox-primary"
								/>
								{t("hideSlowTrains")}
							</label>
						)}
					</div>
				)}
				{generalMessages.length > 0 && (
					<PassengerInfoBanner messages={generalMessages} />
				)}
				{hasNoTrains && (
					<p
						class="py-10 text-center text-base-content/60"
						role="status"
						data-testid="no-trains"
					>
						{t("noTrainsInWindow")}
					</p>
				)}
				<div ref={listContainerRef} class="flex flex-col gap-4">
					{displayedTrains.map((train, index) => {
						const journeyKey = `${train.trainNumber}-${stationCode}-${destinationCode}`;
						const isSlow = isTrainSlow(train);
						const isHiddenByFilter = hideSlowTrains && isSlow;
						const originTime =
							train.originDepartureTime ??
							train.timeTableRows[0]?.scheduledTime;
						let trainMessages: ActiveMessage[] | undefined;
						if (originTime) {
							const originDate = helsinkiParts(new Date(originTime)).date;
							trainMessages = perTrainMessages.get(
								trainMessageKey(train.trainNumber, originDate),
							);
						}
						return (
							<div
								key={journeyKey}
								data-journey-key={journeyKey}
								class={`train-row ${
									departedTrains.has(journeyKey)
										? ""
										: isHiddenByFilter
											? "train-row-hidden"
											: "animate-scale-in [animation-fill-mode:backwards] max-h-[500px]"
								}`}
								style={{
									animationDelay:
										departedTrains.has(journeyKey) || isHiddenByFilter
											? "0s"
											: `${Math.min(index, 6) * 0.04}s`,
								}}
							>
								<MemoizedTrainCard
									train={train}
									stationCode={stationCode}
									destinationCode={destinationCode}
									currentTime={currentTime}
									onDepart={() => handleTrainDeparted(journeyKey)}
									onReappear={() => handleTrainReappear(journeyKey)}
									getDurationSpeedType={getDurationSpeedType}
									messages={trainMessages}
									fromName={fromStation?.name}
									toName={toStation?.name}
								/>
							</div>
						);
					})}
				</div>
				{hasMoreTrains && (
					<div class="flex justify-center mt-6">
						<button
							type="button"
							onClick={() => {
								hapticLight();
								setDisplayedTrainCount((prev) => prev + INITIAL_TRAIN_COUNT);
							}}
							class="btn bg-white dark:bg-base-100 border-2 border-gray-200 dark:border-gray-700 hover:border-[#8c4799] dark:hover:border-[#b388ff] hover:bg-[#8c4799] dark:hover:bg-[#b388ff] hover:text-white transition-all duration-200 touch-manipulation select-none rounded-2xl px-8 py-3 shadow-md hover:shadow-lg font-medium text-gray-700 dark:text-gray-200 hover:scale-105 active:scale-95"
						>
							<svg
								xmlns="http://www.w3.org/2000/svg"
								viewBox="0 0 24 24"
								fill="none"
								stroke="currentColor"
								stroke-width="2"
								stroke-linecap="round"
								stroke-linejoin="round"
								class="w-5 h-5"
								aria-hidden="true"
							>
								<polyline points="6 9 12 15 18 9" />
							</svg>
							{t("showMore")}
						</button>
					</div>
				)}
			</div>
		</div>
	);
}
