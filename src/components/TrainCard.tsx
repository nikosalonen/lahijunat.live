/** @format */

import {
	useCallback,
	useEffect,
	useMemo,
	useRef,
	useState,
} from "preact/hooks";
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
import { showToast } from "@/utils/toast";
import type { Train } from "../types";
import { takeNewArrivals } from "../utils/announcementArrivals";
import { getRelevantTrackInfo } from "../utils/api";
import { hapticImpact } from "../utils/haptics";
import type { ActiveMessage } from "../utils/passengerInfo";
import {
	calculateDuration,
	formatDuration,
	formatTime,
	getDepartureDate,
} from "../utils/trainUtils";
import { t } from "../utils/translations";
import { getDebugMode, subscribeToDebugMode } from "./DebugToggle";
import DelayBadge from "./DelayBadge";
import TimeDisplay from "./TimeDisplay";
import TrainAnnouncements from "./TrainAnnouncements";

// Fixed reference point for animation sync - captured once at module load
const ANIMATION_SYNC_BASELINE = Date.now();
const ANIMATION_DURATION_MS = 4000;

interface Props {
	train: Train;
	stationCode: string;
	destinationCode: string;
	currentTime: Date;
	onDepart?: () => void;
	/**
	 * Called when a train that had been considered departed becomes non-departed again
	 * due to its estimate moving back to now or the future (minutesToDeparture >= 0).
	 */
	onReappear?: () => void;
	getDurationSpeedType?: (
		durationMinutes: number,
	) => "fast" | "slow" | "normal";
	messages?: ActiveMessage[];
	/** Finnish names of the route's stations, for the push alert title. */
	fromName?: string;
	toName?: string;
}

// How long a newly arrived announcement's strip pulses (two 0.8 s rings)
const ANNOUNCEMENT_PULSE_MS = 2000;
const TOAST_TEXT_MAX_LENGTH = 100;

const shortenForToast = (text: string) =>
	text.length > TOAST_TEXT_MAX_LENGTH
		? `${text.slice(0, TOAST_TEXT_MAX_LENGTH - 1).trimEnd()}…`
		: text;

// Track, cancelled and countdown badges share one size so they line up
const CARD_BADGE_SIZE =
	"h-7 px-2.5 text-sm sm:h-8 sm:px-3 sm:text-base font-semibold";

// Swipe gesture constants
const SWIPE_THRESHOLD = 60; // px required to trigger action
const SWIPE_RESISTANCE = 0.4; // Resistance factor for visual feedback

const formatMinutesToDeparture = (departure: Date, currentTime: Date) => {
	const diffMs = departure.getTime() - currentTime.getTime();
	const diffMinutes = diffMs / (1000 * 60);
	// For negative times (past departure), use floor to show how many minutes ago
	// For positive times (future departure), use floor to show complete minutes until departure
	return Math.floor(diffMinutes);
};

const isDepartingSoon = (departure: Date, currentTime: Date) => {
	const diffMinutes =
		(departure.getTime() - currentTime.getTime()) / (1000 * 60);
	return diffMinutes >= 0 && diffMinutes <= 5;
};

const getCardStyle = (
	isCancelled: boolean,
	minutesToDeparture: number | null,
	isDepartingSoon: boolean,
	isHighlighted: boolean,
) => {
	// Note: shadow/border are on the overflow wrapper, card just handles background.
	// Each state sets its own background, so two bg-* classes never compete.
	// The soft-blink animations in global.css rest on these same colours; if
	// they differ, the card jumps when an animation starts or ends.
	const baseStyles = "card rounded-xl relative";
	const plainBackground = "bg-white dark:bg-gray-800";
	// Same colours as the rest frame of the soft-blink-highlight animation
	const highlightBackground = "bg-[#faf7ff] dark:bg-[#2d1a33]";

	// Priority 1: Cancelled trains
	if (isCancelled)
		return `${baseStyles} bg-red-50 dark:bg-red-950 border-red-300 dark:border-red-800`;

	// Priority 2: Departed trains
	// Do not set opacity via class; fade is driven by inline style and transitionend

	// Priority 3: Highlighted + Departing soon (< 5 min) - Purple highlight with blinking
	// Note: Border styling moved to wrapper div to avoid clipping issues
	if (
		isHighlighted &&
		isDepartingSoon &&
		minutesToDeparture !== null &&
		minutesToDeparture >= 0
	) {
		return `${baseStyles} ${highlightBackground} animate-soft-blink-highlight dark:animate-soft-blink-highlight-dark`;
	}

	// Priority 4: Highlighted (not departing soon) - Static purple highlight
	// Note: Border styling moved to wrapper div to avoid clipping issues
	if (isHighlighted)
		return `${baseStyles} ${highlightBackground} dark:border-primary/30`;

	// Priority 5: Departing soon (not highlighted) - Regular blinking
	if (
		isDepartingSoon &&
		minutesToDeparture !== null &&
		minutesToDeparture >= 0
	) {
		return `${baseStyles} ${plainBackground} animate-soft-blink dark:animate-soft-blink-dark`;
	}

	// Default case
	return `${baseStyles} ${plainBackground}`;
};

// Get wrapper styles for highlighted state (applied to outer div to avoid overflow clipping)
const getWrapperHighlightStyle = (isHighlighted: boolean) => {
	if (!isHighlighted) return "";
	return "ring-4 ring-[#8c4799] dark:ring-[#b388ff]";
};

export default function TrainCard({
	train,
	stationCode,
	destinationCode,
	currentTime,
	onDepart,
	onReappear,
	getDurationSpeedType,
	messages,
	fromName,
	toName,
}: Props) {
	const [, setLanguageChange] = useState(0);
	const [isHighlighted, setIsHighlighted] = useState(false);
	const [hasDeparted, setHasDeparted] = useState(false);
	const [opacity, setOpacity] = useState(1);
	const [trackMemory, setTrackMemory] = useState<
		Record<string, { track: string; timestamp: number }>
	>({});
	const [isTrackFlipped, setIsTrackFlipped] = useState(false);
	const [showDebugPanel, setShowDebugPanel] = useState(() => getDebugMode());
	const fadeRafRef = useRef<number | null>(null);

	// Phase-sync the blink animation across cards: every time the animation
	// (re)starts (mount, highlight/dark-mode class swap, display:none round-trip),
	// recompute the negative delay from the shared baseline so all cards align.
	const [blinkDelay, setBlinkDelay] = useState<string | undefined>(undefined);
	const handleCardAnimationStart = useCallback((e: AnimationEvent) => {
		if (e.target !== e.currentTarget) return;
		if (!e.animationName.startsWith("soft-blink")) return;
		setBlinkDelay(
			`-${(Date.now() - ANIMATION_SYNC_BASELINE) % ANIMATION_DURATION_MS}ms`,
		);
	}, []);

	// Swipe gesture state
	const [swipeOffset, setSwipeOffset] = useState(0);
	const [isTransitioning, setIsTransitioning] = useState(false);
	const hasMessages = (messages?.length ?? 0) > 0;
	const touchStartRef = useRef<{ x: number; y: number } | null>(null);
	const isSwipingRef = useRef(false);
	const hasTriggeredRef = useRef(false);
	const swipeTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);

	// Clear swipe timeout on unmount
	useEffect(() => {
		return () => {
			if (swipeTimeoutRef.current) {
				clearTimeout(swipeTimeoutRef.current);
			}
		};
	}, []);

	// Subscribe to global debug mode changes
	useEffect(() => {
		return subscribeToDebugMode(setShowDebugPanel);
	}, []);

	// Memoize all time-dependent calculations
	const {
		departureRow,
		arrivalRow,
		minutesToDeparture,
		departingSoon,
		timeDifferenceMinutes,
		duration,
		durationSpeedType,
		cardStyle,
		wrapperHighlightStyle,
	} = useMemo(() => {
		const departureRow = train.timeTableRows.find(
			(row) => row.stationShortCode === stationCode && row.type === "DEPARTURE",
		);

		const arrivalRow = train.timeTableRows.find(
			(row) =>
				row.stationShortCode === destinationCode && row.type === "ARRIVAL",
		);

		if (!departureRow) {
			return {
				departureRow: null,
				arrivalRow: null,
				minutesToDeparture: null,
				departingSoon: false,
				timeDifferenceMinutes: 0,
				duration: null,
				cardStyle: getCardStyle(train.cancelled, null, false, isHighlighted),
				wrapperHighlightStyle: getWrapperHighlightStyle(isHighlighted),
			};
		}

		const minutesToDeparture = formatMinutesToDeparture(
			getDepartureDate(departureRow),
			currentTime,
		);

		const departingSoon = isDepartingSoon(
			getDepartureDate(departureRow),
			currentTime,
		);

		const timeDifferenceMinutes = departureRow.differenceInMinutes ?? 0;

		const arrivalTime =
			arrivalRow?.liveEstimateTime ?? arrivalRow?.scheduledTime;
		const duration = arrivalTime
			? calculateDuration(getDepartureDate(departureRow), arrivalTime)
			: null;

		// Judge route speed on scheduled times, never the live duration above.
		// The median it is compared against is built from scheduled times
		// (see TrainList's allTrainDurations), so feeding it a delayed live
		// duration turns somebody else's delay into a "slow" route.
		const scheduledDuration = arrivalRow
			? calculateDuration(departureRow.scheduledTime, arrivalRow.scheduledTime)
			: null;

		const durationSpeedType =
			scheduledDuration && getDurationSpeedType
				? getDurationSpeedType(
						scheduledDuration.hours * 60 + scheduledDuration.minutes,
					)
				: "normal";

		const cardStyle = getCardStyle(
			train.cancelled,
			minutesToDeparture,
			departingSoon,
			isHighlighted,
		);

		const wrapperHighlightStyle = getWrapperHighlightStyle(isHighlighted);

		return {
			departureRow,
			arrivalRow,
			minutesToDeparture,
			departingSoon,
			timeDifferenceMinutes,
			duration,
			durationSpeedType,
			cardStyle,
			wrapperHighlightStyle,
		};
	}, [
		train,
		stationCode,
		destinationCode,
		currentTime,
		isHighlighted,
		getDurationSpeedType,
	]);

	// Track depart/undepart transitions
	useEffect(() => {
		const departed = Boolean(train.isDeparted);
		if (departed && !hasDeparted) {
			setHasDeparted(true);
		} else if (!departed && hasDeparted) {
			setHasDeparted(false);
			onReappear?.();
		}
	}, [train.isDeparted, hasDeparted, onReappear]);

	// Drive fade animation based on hasDeparted state
	// First show grayed-out state, then fade out after a delay
	const fadeDelayRef = useRef<ReturnType<typeof setTimeout> | null>(null);
	const departFallbackRef = useRef<ReturnType<typeof setTimeout> | null>(null);
	// Keep the latest onDepart reachable from timers without re-running the
	// effect (the parent passes a new inline closure on every render)
	const onDepartRef = useRef(onDepart);
	onDepartRef.current = onDepart;

	useEffect(() => {
		if (!hasDeparted) {
			if (fadeRafRef.current !== null) {
				cancelAnimationFrame(fadeRafRef.current);
				fadeRafRef.current = null;
			}
			if (fadeDelayRef.current !== null) {
				clearTimeout(fadeDelayRef.current);
				fadeDelayRef.current = null;
			}
			if (departFallbackRef.current !== null) {
				clearTimeout(departFallbackRef.current);
				departFallbackRef.current = null;
			}
			setOpacity(1);
			return;
		}

		// Keep opacity at 1 initially to show grayed-out state
		setOpacity(1);

		// After delay, start the fade-out animation
		fadeDelayRef.current = setTimeout(() => {
			const rafId = requestAnimationFrame(() => {
				setOpacity(0);
			});
			fadeRafRef.current = rafId;
			// Fallback: if the opacity transition never completes (e.g. the row
			// is display:none so transitionend never fires), still notify the
			// parent after the transition duration (700ms) plus a margin.
			departFallbackRef.current = setTimeout(() => {
				departFallbackRef.current = null;
				onDepartRef.current?.();
			}, 1200);
		}, 2000); // 2 second delay to show grayed-out state

		return () => {
			if (fadeDelayRef.current !== null) {
				clearTimeout(fadeDelayRef.current);
				fadeDelayRef.current = null;
			}
			if (fadeRafRef.current !== null) {
				cancelAnimationFrame(fadeRafRef.current);
				fadeRafRef.current = null;
			}
			if (departFallbackRef.current !== null) {
				clearTimeout(departFallbackRef.current);
				departFallbackRef.current = null;
			}
		};
	}, [hasDeparted]);

	// Initialize storage on mount
	useEffect(() => {
		initStorage();
	}, []);

	useEffect(() => {
		// Load highlighted state from storage (sync read from cache)
		const favorites = getFavoritesSync();
		const trainData = favorites[train.trainNumber];

		if (trainData) {
			// Check if the highlight has expired
			if (
				trainData.removeAfter &&
				new Date(trainData.removeAfter) < currentTime
			) {
				// Remove expired highlight
				removeFavorite(train.trainNumber).catch((err) => {
					console.warn("[TrainCard] Failed to remove expired favorite:", err);
				});
				setIsHighlighted(false);
			} else {
				setIsHighlighted(trainData.highlighted);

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
								"[TrainCard] Failed to update favorite removeAfter:",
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
						console.warn("[TrainCard] Failed to update track change:", err);
					});
				} else if (departureRow && !trainData.track) {
					// First time storing track
					updateFavorite(train.trainNumber, {
						track: departureRow.commercialTrack,
					}).catch((err) => {
						console.warn("[TrainCard] Failed to update track info:", err);
					});
				}
			}
		} else {
			setIsHighlighted(false);
		}
	}, [train.trainNumber, currentTime, train.timeTableRows, stationCode]);

	// Prime trackMemory from localStorage on mount to avoid stale baseline
	useEffect(() => {
		const MAX_AGE_MS = 1 * 60 * 60 * 1000; // 1 hour
		const MAX_ENTRIES = 1000;
		const now = Date.now();

		try {
			const stored = JSON.parse(localStorage.getItem("trackMemory") || "{}");
			if (!stored || typeof stored !== "object") {
				return;
			}

			// Cleanup old entries
			const cleaned: Record<string, { track: string; timestamp: number }> = {};
			for (const [journeyKey, entry] of Object.entries(stored)) {
				const entryData = entry as { track: string; timestamp: number };
				if (entryData && typeof entryData === "object" && entryData.timestamp) {
					if (now - entryData.timestamp <= MAX_AGE_MS) {
						cleaned[journeyKey] = entryData;
					}
				}
			}

			// If too many entries, remove oldest
			const entries = Object.entries(cleaned);
			if (entries.length >= MAX_ENTRIES) {
				entries
					.sort(([, a], [, b]) => a.timestamp - b.timestamp)
					.slice(0, entries.length - MAX_ENTRIES + 1)
					.forEach(([journeyKey]) => {
						delete cleaned[journeyKey];
					});
			}

			// Update localStorage with cleaned data and prime state
			if (Object.keys(cleaned).length > 0) {
				localStorage.setItem("trackMemory", JSON.stringify(cleaned));
				setTrackMemory(cleaned);
			}
		} catch {
			// Ignore parse errors, state remains empty
		}
	}, []); // Run once on mount

	// Store and check original track for all trains (not just highlighted)
	useEffect(() => {
		const trackInfo = getRelevantTrackInfo(train, stationCode, destinationCode);
		if (!trackInfo) return;

		const currentTrack = trackInfo.track;
		const now = Date.now();
		const MAX_AGE_MS = 1 * 60 * 60 * 1000; // 1 hour
		const MAX_ENTRIES = 1000;

		// Always read the latest from localStorage (safe parse)
		let latestTrackMemory: Record<string, { track: string; timestamp: number }>;
		try {
			latestTrackMemory = JSON.parse(
				localStorage.getItem("trackMemory") || "{}",
			);
		} catch {
			latestTrackMemory = {} as Record<
				string,
				{ track: string; timestamp: number }
			>;
		}

		// Cleanup old entries
		for (const journeyKey of Object.keys(latestTrackMemory)) {
			const entry = latestTrackMemory[journeyKey];
			if (now - entry.timestamp > MAX_AGE_MS) {
				delete latestTrackMemory[journeyKey];
			}
		}

		// If too many entries, remove oldest
		const entries = Object.entries(latestTrackMemory);
		if (entries.length >= MAX_ENTRIES) {
			entries
				.sort(
					([, a], [, b]) =>
						(a as { timestamp: number }).timestamp -
						(b as { timestamp: number }).timestamp,
				)
				.slice(0, entries.length - MAX_ENTRIES + 1)
				.forEach(([journeyKey]) => {
					delete latestTrackMemory[journeyKey];
				});
		}

		// Update or add this journey
		if (
			!latestTrackMemory[trackInfo.journeyKey] ||
			latestTrackMemory[trackInfo.journeyKey].track !== currentTrack
		) {
			latestTrackMemory[trackInfo.journeyKey] = {
				track: currentTrack,
				timestamp: now,
			};
			localStorage.setItem("trackMemory", JSON.stringify(latestTrackMemory));
			setTrackMemory(latestTrackMemory); // keep state in sync
		}
	}, [train.trainNumber, train.timeTableRows, stationCode, destinationCode]);

	// Memoized track change check - determines which track changed (departure or arrival)
	const trackChangeInfo = useMemo(() => {
		const trackInfo = getRelevantTrackInfo(train, stationCode, destinationCode);
		if (!trackInfo) return { changed: false, changedSide: null };

		const currentTrack = trackInfo.track;
		const storedTrack = trackMemory[trackInfo.journeyKey]?.track;
		const trackChanged =
			storedTrack && currentTrack && storedTrack !== currentTrack;

		if (!trackChanged) return { changed: false, changedSide: null };

		// Determine which side changed (departure or arrival)
		const departureRow = train.timeTableRows.find(
			(row) => row.stationShortCode === stationCode && row.type === "DEPARTURE",
		);
		const arrivalRow = train.timeTableRows.find(
			(row) =>
				row.stationShortCode === destinationCode && row.type === "ARRIVAL",
		);

		if (!departureRow) return { changed: false, changedSide: null };

		// Check if departure track changed from stored
		const departureChanged = departureRow.commercialTrack !== storedTrack;

		// Check if arrival track changed from stored (only if arrival exists and differs from departure)
		const arrivalChanged =
			arrivalRow &&
			arrivalRow.commercialTrack !== storedTrack &&
			arrivalRow.commercialTrack !== departureRow.commercialTrack;

		// Determine which side to show the indicator on
		let changedSide: "departure" | "arrival" | null = null;
		if (departureChanged) {
			changedSide = "departure";
		} else if (arrivalChanged) {
			changedSide = "arrival";
		}

		return { changed: trackChanged, changedSide };
	}, [
		train.trainNumber,
		train.timeTableRows,
		stationCode,
		destinationCode,
		trackMemory,
	]);

	const isTrackChanged = trackChangeInfo.changed;

	const getTrackBadgeClass = (side: "departure" | "arrival") =>
		trackChangeInfo.changedSide === side && isTrackChanged
			? "animate-track-flash badge-error badge-outline group-hover:bg-error/20 dark:group-hover:bg-error/30 group-hover:scale-105"
			: "bg-gray-100 text-gray-700 border border-gray-300 dark:bg-gray-700 dark:text-gray-200 dark:border-gray-600 group-hover:bg-gray-200 dark:group-hover:bg-gray-600 group-hover:scale-105";

	// Notify via toast when a highlighted train's track changes
	const prevTrackChangedRef = useRef(false);
	useEffect(() => {
		if (isHighlighted && isTrackChanged && !prevTrackChangedRef.current) {
			const trackInfo = getRelevantTrackInfo(
				train,
				stationCode,
				destinationCode,
			);
			if (trackInfo) {
				showToast(
					`${t("trackChangedNotification")}: ${train.commuterLineID} → ${t("track")} ${trackInfo.track}`,
					"warning",
					6000,
				);
			}
		}
		prevTrackChangedRef.current = !!isTrackChanged;
	}, [isTrackChanged, isHighlighted, train, stationCode, destinationCode]);

	// An announcement that goes live while the app is open, often only minutes
	// before departure, is easy to miss. Pulse its strip, and on a favorite
	// train also show a toast.
	const [arrivedMessages, setArrivedMessages] = useState<ActiveMessage[]>([]);
	useEffect(() => {
		if (!messages || messages.length === 0) return;
		const arrivals = takeNewArrivals(messages);
		if (arrivals.length > 0) setArrivedMessages(arrivals);
	}, [messages]);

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
		if (!isHighlighted || arrivedMessages.length === 0) return;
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
	}, [arrivedMessages, isHighlighted, train, stationCode]);

	// Handler for flipping the track badge
	const handleTrackFlip = () => {
		setIsTrackFlipped((prev) => !prev);
		hapticImpact();
	};

	// Keyboard handler for accessibility
	const handleTrackKeyDown = (e: globalThis.KeyboardEvent) => {
		if (e.key === "Enter" || e.key === " ") {
			e.preventDefault();
			handleTrackFlip();
		}
	};

	useEffect(() => {
		const handleLanguageChange = () => {
			setLanguageChange((prev) => prev + 1);
		};

		window.addEventListener("languagechange", handleLanguageChange);
		return () =>
			window.removeEventListener("languagechange", handleLanguageChange);
	}, []);

	const handleFavorite = useCallback(() => {
		const newHighlighted = !isHighlighted;
		hapticImpact();
		setIsHighlighted(newHighlighted);

		if (newHighlighted) {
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
					console.warn("[TrainCard] Failed to build alert target:", err);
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
							"[TrainCard] Failed to save favorite, reverting:",
							err,
						);
						setIsHighlighted(false);
					});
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
						"[TrainCard] Failed to remove favorite, reverting:",
						err,
					);
					setIsHighlighted(true);
				});
		}
	}, [isHighlighted, train, stationCode, destinationCode, fromName, toName]);

	// Swipe gesture handlers (touch-only)
	const handleTouchStart = useCallback((e: TouchEvent) => {
		if (e.touches.length !== 1) return;
		const touch = e.touches[0];
		touchStartRef.current = { x: touch.clientX, y: touch.clientY };
		isSwipingRef.current = false;
		hasTriggeredRef.current = false;
		setIsTransitioning(false);
	}, []);

	const handleTouchMove = useCallback((e: TouchEvent) => {
		if (!touchStartRef.current || e.touches.length !== 1) return;

		const touch = e.touches[0];
		const deltaX = touch.clientX - touchStartRef.current.x;
		const deltaY = touch.clientY - touchStartRef.current.y;

		// If vertical movement is dominant at the start, don't start a swipe
		if (!isSwipingRef.current) {
			if (Math.abs(deltaY) > 10 && Math.abs(deltaY) > Math.abs(deltaX)) {
				// Vertical scroll - don't interfere
				touchStartRef.current = null;
				return;
			}
			if (Math.abs(deltaX) > 10) {
				isSwipingRef.current = true;
			}
		}

		if (isSwipingRef.current) {
			// Prevent vertical scroll while swiping horizontally
			e.preventDefault();
			setSwipeOffset(deltaX);
		}
	}, []);

	const handleTouchEnd = useCallback(() => {
		if (!touchStartRef.current) return;

		const triggered =
			Math.abs(swipeOffset) >= SWIPE_THRESHOLD && !hasTriggeredRef.current;

		if (triggered) {
			hasTriggeredRef.current = true;
			// Trigger haptic feedback
			if (navigator.vibrate) {
				navigator.vibrate(10);
			}
			hapticImpact();
			// Toggle favorite
			handleFavorite();
		}

		// Animate back to center
		setIsTransitioning(true);
		setSwipeOffset(0);

		// Clear any existing timeout before setting a new one
		if (swipeTimeoutRef.current) {
			clearTimeout(swipeTimeoutRef.current);
		}

		// Reset state after transition
		swipeTimeoutRef.current = setTimeout(() => {
			setIsTransitioning(false);
			swipeTimeoutRef.current = null;
		}, 300);

		touchStartRef.current = null;
		isSwipingRef.current = false;
	}, [swipeOffset, handleFavorite]);

	// Handle touch cancel (OS interruption) - reset state without triggering action
	const handleTouchCancel = useCallback(() => {
		// Animate back to center
		setIsTransitioning(true);
		setSwipeOffset(0);

		// Clear any existing timeout before setting a new one
		if (swipeTimeoutRef.current) {
			clearTimeout(swipeTimeoutRef.current);
		}

		// Reset state after transition
		swipeTimeoutRef.current = setTimeout(() => {
			setIsTransitioning(false);
			swipeTimeoutRef.current = null;
		}, 300);

		touchStartRef.current = null;
		isSwipingRef.current = false;
		hasTriggeredRef.current = false;
	}, []);

	if (!departureRow) return null;

	const hasDerivedActualDeparture = Boolean(
		departureRow.actualTime ?? train.departedAt,
	);
	const isDevMode = import.meta.env.DEV;
	const debugState = isDevMode
		? {
				trainIsDeparted: Boolean(train.isDeparted),
				hasDeparted,
				isDepartingSoon: departingSoon,
				minutesToDeparture,
				opacity,
				departureActual: departureRow.actualTime ?? null,
				derivedDepartedAt: train.departedAt ?? null,
				departureEstimate: departureRow.liveEstimateTime ?? null,
				departureScheduled: departureRow.scheduledTime ?? null,
			}
		: null;
	const formatDebugValue = (value: unknown) => {
		if (value === null || value === undefined) return "null";
		if (typeof value === "boolean") return value ? "true" : "false";
		if (typeof value === "number") {
			if (Number.isNaN(value)) return "NaN";
			if (!Number.isFinite(value)) return value > 0 ? "Infinity" : "-Infinity";
			return value.toString();
		}
		return String(value);
	};

	// Calculate visual offset with resistance
	const visualOffset = swipeOffset * SWIPE_RESISTANCE;
	const isSwipeActive = Math.abs(swipeOffset) > 0;

	return (
		<>
			<div
				class={`rounded-xl transition-all duration-700 ease-in-out ${wrapperHighlightStyle} ${hasDeparted ? "grayscale opacity-50" : ""}`}
				style={{
					// Only use inline opacity when actively fading (overrides the opacity-50 class)
					opacity: hasDeparted && opacity < 1 ? opacity : undefined,
					// Slide out to the right while fading, like a train leaving the board
					transform:
						hasDeparted && opacity < 1 ? "translateX(2rem)" : undefined,
				}}
				onTransitionEnd={(e) => {
					if (e.target !== e.currentTarget) return;
					if (e.propertyName === "opacity" && hasDeparted && opacity === 0) {
						if (departFallbackRef.current !== null) {
							clearTimeout(departFallbackRef.current);
							departFallbackRef.current = null;
						}
						onDepart?.();
					}
				}}
			>
				{/* Inner wrapper for overflow clipping (swipe reveals) - shadow/border applied here */}
				<div class="train-card-lift relative overflow-hidden rounded-xl shadow-[0_2px_8px_rgba(0,0,0,0.08),0_1px_2px_rgba(0,0,0,0.06)] border border-gray-200 dark:border-gray-600 dark:shadow-[0_4px_16px_rgba(0,0,0,0.4)]">
					{/* Left reveal - shown when swiping right */}
					<div
						class={`absolute inset-y-0 left-0 w-16 flex items-center justify-center transition-opacity duration-150 ${
							isHighlighted
								? "bg-gray-400 dark:bg-gray-600"
								: "bg-pink-500 dark:bg-pink-600"
						} ${swipeOffset > 20 ? "opacity-100" : "opacity-0"}`}
						aria-hidden="true"
					>
						<svg
							class="w-6 h-6 text-white"
							fill={isHighlighted ? "none" : "currentColor"}
							stroke="currentColor"
							strokeWidth={isHighlighted ? 2 : 0}
							viewBox="0 0 20 20"
							role="img"
							aria-label="Heart"
						>
							<path
								fillRule="evenodd"
								d="M3.172 5.172a4 4 0 015.656 0L10 6.343l1.172-1.171a4 4 0 115.656 5.656L10 17.657l-6.828-6.829a4 4 0 010-5.656z"
								clipRule="evenodd"
							/>
						</svg>
					</div>

					{/* Right reveal - shown when swiping left */}
					<div
						class={`absolute inset-y-0 right-0 w-16 flex items-center justify-center transition-opacity duration-150 ${
							isHighlighted
								? "bg-gray-400 dark:bg-gray-600"
								: "bg-pink-500 dark:bg-pink-600"
						} ${swipeOffset < -20 ? "opacity-100" : "opacity-0"}`}
						aria-hidden="true"
					>
						<svg
							class="w-6 h-6 text-white"
							fill={isHighlighted ? "none" : "currentColor"}
							stroke="currentColor"
							strokeWidth={isHighlighted ? 2 : 0}
							viewBox="0 0 20 20"
							role="img"
							aria-label="Heart"
						>
							<path
								fillRule="evenodd"
								d="M3.172 5.172a4 4 0 015.656 0L10 6.343l1.172-1.171a4 4 0 115.656 5.656L10 17.657l-6.828-6.829a4 4 0 010-5.656z"
								clipRule="evenodd"
							/>
						</svg>
					</div>

					{/* Card content with transform */}
					<div
						class={`${cardStyle} w-full max-w-full text-left relative select-none ${
							isTransitioning
								? "transition-transform duration-300 ease-out"
								: ""
						}`}
						style={{
							transform:
								isSwipeActive || isTransitioning
									? `translateX(${visualOffset}px)`
									: undefined,
							animationDelay: departingSoon ? blinkDelay : undefined,
							WebkitTouchCallout: "none",
							WebkitTapHighlightColor: "transparent",
						}}
						onAnimationStart={handleCardAnimationStart}
						onTouchStart={handleTouchStart}
						onTouchMove={handleTouchMove}
						onTouchEnd={handleTouchEnd}
						onTouchCancel={handleTouchCancel}
						data-train-number={train.trainNumber}
						data-train-cancelled={train.cancelled}
						data-train-line={train.commuterLineID}
						data-train-unknown-delay={
							departureRow?.unknownDelay ? "true" : "false"
						}
					>
						<div class="card-body p-3 sm:p-4">
							<div class="grid grid-cols-[auto_minmax(0,1fr)_auto] gap-x-2.5 sm:gap-x-4 gap-y-1.5 sm:gap-y-2 items-center">
								{/* Col 1: Line badge, spanning every row (wrapper always rendered) */}
								<div
									class={hasMessages ? "row-span-3 self-start" : "row-span-2"}
								>
									{train.commuterLineID && (
										<button
											onClick={handleFavorite}
											aria-label={
												isHighlighted ? t("unfavorite") : t("favorite")
											}
											type="button"
											class={`flex-shrink-0 h-12 w-12 sm:h-16 sm:w-16 flex items-center justify-center text-lg sm:text-xl font-bold rounded-2xl shadow-brand-medium transition-transform duration-300 relative group touch-manipulation select-none focus:outline-none border-none ring-0 ${
												train.cancelled
													? "bg-red-600 text-white"
													: "bg-[#8c4799] text-white"
											}`}
										>
											{train.commuterLineID}
											{isHighlighted && (
												<div class="absolute top-0 right-0 bg-error rounded-full p-1 shadow animate-favorite-pop">
													<svg
														class="w-2.5 h-2.5 text-white"
														fill="currentColor"
														viewBox="0 0 20 20"
														aria-hidden="true"
													>
														<title>Favorite</title>
														<path
															fillRule="evenodd"
															d="M3.172 5.172a4 4 0 015.656 0L10 6.343l1.172-1.171a4 4 0 115.656 5.656L10 17.657l-6.828-6.829a4 4 0 010-5.656z"
															clipRule="evenodd"
														/>
													</svg>
												</div>
											)}
										</button>
									)}
								</div>

								{/* Row 1, Col 2: Times */}
								<div class="card-title p-0 min-w-0">
									<TimeDisplay
										departureRow={departureRow}
										arrivalRow={arrivalRow}
									/>
								</div>

								{/* Row 1, Col 3: Track badge (or cancelled badge) */}
								<div class="flex items-center justify-self-end gap-1.5">
									{train.cancelled ? (
										<span
											class={`badge badge-error text-white ${CARD_BADGE_SIZE}`}
										>
											{t("cancelled")}
										</span>
									) : (
										<>
											{/* Interactive Flippable Track Badge */}
											<div class="indicator">
												<button
													type="button"
													onClick={handleTrackFlip}
													onKeyDown={handleTrackKeyDown}
													aria-label={
														!isTrackFlipped
															? `${t("track")} ${departureRow.commercialTrack}${trackChangeInfo.changedSide === "departure" && isTrackChanged ? ` (${t("changed")})` : ""}. ${arrivalRow ? t("clickToSeeArrivalTrack") : ""}`
															: `${arrivalRow ? `${t("arrivalTrack")} ${arrivalRow.commercialTrack}` : `${t("track")} ${departureRow.commercialTrack}`}${trackChangeInfo.changedSide === "arrival" && isTrackChanged ? ` (${t("changed")})` : ""}. ${t("clickToSeeDepartureTrack")}`
													}
													aria-pressed={isTrackFlipped}
													// The badge is 28 px tall; `after` grows the tap
													// area to 44 px
													class="relative after:absolute after:-inset-x-1 after:-inset-y-2 group cursor-pointer focus-ring bg-transparent border-0 p-0"
												>
													<div
														class="relative inline-block"
														style={{
															perspective: "1000px",
														}}
													>
														<div
															style={{
																transformStyle: "preserve-3d",
																transform: isTrackFlipped
																	? "rotateY(180deg)"
																	: "rotateY(0deg)",
																transition: "transform 0.4s ease-out",
																position: "relative",
															}}
														>
															{/* Front face - Departure Track */}
															<div
																class={`badge ${CARD_BADGE_SIZE} transition-[color,background-color,border-color,transform,opacity] duration-200 ${getTrackBadgeClass(
																	"departure",
																)} whitespace-nowrap`}
																style={{
																	backfaceVisibility: "hidden",
																	WebkitBackfaceVisibility: "hidden",
																}}
															>
																{t("track")} {departureRow.commercialTrack}
																{/* Swap arrows: a tap shows the arrival track. Hidden
																    on narrow phones, where the times need the room:
																    a late train's ~ marks would push its arrival time
																    onto a second line and make the card taller. */}
																{arrivalRow && (
																	<svg
																		class="hidden min-[390px]:inline-block w-3.5 h-3.5 ml-1.5 opacity-60"
																		viewBox="0 0 24 24"
																		fill="none"
																		stroke="currentColor"
																		stroke-width="2.5"
																		stroke-linecap="round"
																		stroke-linejoin="round"
																		aria-hidden="true"
																	>
																		<path d="M7 3 3 7l4 4" />
																		<path d="M3 7h14" />
																		<path d="m17 21 4-4-4-4" />
																		<path d="M21 17H7" />
																	</svg>
																)}
															</div>
															{/* Back face - Arrival Track */}
															<div
																class={`badge ${CARD_BADGE_SIZE} transition-[color,background-color,border-color,transform,opacity] duration-200 ${getTrackBadgeClass(
																	"arrival",
																)} whitespace-nowrap`}
																style={{
																	backfaceVisibility: "hidden",
																	WebkitBackfaceVisibility: "hidden",
																	transform: "rotateY(180deg)",
																	position: "absolute",
																	top: 0,
																	left: 0,
																	right: 0,
																}}
															>
																{arrivalRow ? (
																	<>
																		<svg
																			class="inline-block w-3 h-3 mr-1"
																			fill="currentColor"
																			viewBox="0 0 448 512"
																			aria-hidden="true"
																		>
																			<path d="M438.6 278.6c12.5-12.5 12.5-32.8 0-45.3l-160-160c-12.5-12.5-32.8-12.5-45.3 0s-12.5 32.8 0 45.3L338.8 224H32c-17.7 0-32 14.3-32 32s14.3 32 32 32h306.7L233.4 393.4c-12.5 12.5-12.5 32.8 0 45.3s32.8 12.5 45.3 0l160-160z" />
																		</svg>
																		{t("track")} {arrivalRow.commercialTrack}
																	</>
																) : (
																	<>
																		{t("track")} {departureRow.commercialTrack}
																	</>
																)}
															</div>
														</div>
													</div>
												</button>
												{/* Track change indicator - smart positioning */}
												{isTrackChanged &&
													((!isTrackFlipped &&
														trackChangeInfo.changedSide === "departure") ||
														(isTrackFlipped &&
															trackChangeInfo.changedSide === "arrival")) && (
														<span
															class="indicator-item indicator-top indicator-end badge badge-error badge-xs h-3 w-3 p-0 text-xs border-0 -translate-y-0.5 translate-x-0.5"
															aria-hidden="true"
														>
															!
														</span>
													)}
											</div>
										</>
									)}
								</div>

								{/* Row 2, Col 2–3: Train announcements. Always visible, without
								    validity dates: they only matter for this trip. */}
								{hasMessages && messages && (
									<section
										class="col-start-2 col-span-2"
										aria-label={t("passengerInfoTrainAnnouncements")}
									>
										<TrainAnnouncements
											messages={messages}
											listId={`train-${train.trainNumber}-${stationCode}-${destinationCode}-messages`}
											justArrived={arrivedMessages.length > 0}
										/>
									</section>
								)}

								{/* Row 3 with announcements, otherwise row 2, Col 2: Delay and
								    duration. The countdown badge sets this row's height, so a
								    delay badge here does not make a late train's card taller.
								    Rendered whenever the countdown is, so cancelled cards
								    without a duration gain no row. */}
								{(duration || !train.cancelled) && (
									<div class="col-start-2 flex items-center gap-2 min-w-0">
										<DelayBadge
											departureRow={departureRow}
											timeDifferenceMinutes={timeDifferenceMinutes}
										/>
										{duration && (
											<output
												class={`min-w-0 text-sm font-medium flex items-center gap-1.5 truncate ${
													durationSpeedType === "fast"
														? "text-success"
														: durationSpeedType === "slow"
															? "text-warning"
															: "text-base-content/60"
												} ${train.cancelled ? "opacity-0 pointer-events-none select-none" : ""}`}
												aria-hidden={train.cancelled ? "true" : undefined}
												aria-label={
													!train.cancelled
														? `${t("duration")} ${duration.hours} ${t("hours")} ${duration.minutes} ${t("minutes")}`
														: undefined
												}
											>
												<svg
													class="w-4 h-4 flex-shrink-0"
													fill="currentColor"
													viewBox="0 0 512 512"
													aria-hidden="true"
												>
													<path d="M256 0a256 256 0 1 1 0 512A256 256 0 0 1 256 0zm-24 120v136c0 8 4 15.5 10.7 20l96 64c11 7.4 25.9 4.4 33.3-6.7s4.4-25.9-6.7-33.3L280 243.2V120c0-13.3-10.7-24-24-24s-24 10.7-24 24z" />
												</svg>
												<span class="truncate">{formatDuration(duration)}</span>
											</output>
										)}
									</div>
								)}

								{/* Same row as the duration, Col 3: Countdown */}
								{!train.cancelled && (
									<div
										class={`col-start-3 justify-self-end badge badge-success ${CARD_BADGE_SIZE} ${
											!hasDerivedActualDeparture &&
											minutesToDeparture !== null &&
											minutesToDeparture <= 30 &&
											minutesToDeparture >= 0
												? ""
												: "invisible"
										}`}
										aria-hidden={
											hasDerivedActualDeparture ||
											minutesToDeparture === null ||
											minutesToDeparture > 30 ||
											minutesToDeparture < 0
										}
									>
										<span>
											{minutesToDeparture !== null && minutesToDeparture >= 0
												? minutesToDeparture === 0
													? "0 min"
													: `${minutesToDeparture} min`
												: "0 min"}
										</span>
									</div>
								)}
							</div>
							<div aria-live="polite" class="sr-only">
								{train.cancelled
									? t("cancelled")
									: departingSoon
										? t("departingSoon")
										: ""}
							</div>
							{/* Always rendered, so a screen reader notices when an
							    announcement arrives. The text only changes when the most
							    urgent announcement does, so polling does not repeat it. */}
							<p role="status" aria-live="polite" class="sr-only">
								{hasMessages && messages
									? `${t("passengerInfoTrainAnnouncements")}, ${train.commuterLineID ?? ""} ${formatTime(departureRow.scheduledTime)}: ${messages[0].text}`
									: ""}
							</p>
						</div>
					</div>
				</div>
			</div>
			{/* Debug panel - rendered outside card to not affect height */}
			{showDebugPanel && debugState && (
				<div class="mt-1 w-full overflow-hidden rounded border border-dashed border-base-300 bg-base-200/40 p-2 text-xs font-mono text-base-content/70">
					{Object.entries(debugState).map(([label, value]) => (
						<div key={label} class="flex items-center justify-between gap-3">
							<span class="font-semibold uppercase tracking-wide">{label}</span>
							<span class="text-right">{formatDebugValue(value)}</span>
						</div>
					))}
				</div>
			)}
		</>
	);
}
