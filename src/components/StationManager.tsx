/** @format */

import {
	useCallback,
	useEffect,
	useLayoutEffect,
	useMemo,
	useRef,
	useState,
} from "preact/hooks";
import EmptyState from "@/components/EmptyState";
import { useAttributeLanguage } from "../hooks/useAttributeLanguage";
import { useHideSlowTrains } from "../hooks/useHideSlowTrains";
import { useLanguageChange } from "../hooks/useLanguageChange";
import type { RouteInfoData, Station } from "../types";
import { fetchTrainsLeavingFromStation } from "../utils/api";
import {
	hapticLight,
	hapticMedium,
	hapticNotification,
} from "../utils/haptics";
import { calculateDistance, isInFinland } from "../utils/location";
import { fetchRouteInfo } from "../utils/routeInfo";
import { getLocalizedStationName } from "../utils/stationNames";
import {
	buildRoutePath,
	decodePath,
	resolveShortCode,
} from "../utils/stationRoute";
import { t } from "../utils/translations";
import BoardHeader from "./BoardHeader";
import ErrorState from "./ErrorState";
import RouteBoard from "./RouteBoard";
import RouteInfo from "./RouteInfo";
import StationBoard from "./StationBoard";
import StationList from "./StationList";

interface Props {
	stations: Station[];
	initialFromStation?: string | null;
	initialToStation?: string | null;
	/**
	 * Build-time facts about the page's own route or station, shown in a row
	 * under the trains. They describe only the initial selection; for any
	 * other route the row fetches its facts instead.
	 */
	routeInfo?: RouteInfoData;
	// For testing only:
	openList?: "from" | "to" | null;
	setOpenList?: (v: "from" | "to" | null) => void;
}

export type { Props };

const getStoredValue = (key: string): string | null => {
	if (typeof window !== "undefined") {
		return localStorage.getItem(key);
	}
	return null;
};

const setStoredValue = (key: string, value: string): void => {
	if (typeof window !== "undefined") {
		localStorage.setItem(key, value);
	}
};

const isLocalStorageAvailable = () => {
	try {
		return typeof window !== "undefined" && window.localStorage !== null;
	} catch {
		return false;
	}
};

export default function StationManager({
	stations,
	initialFromStation,
	initialToStation,
	routeInfo,
	openList: openListProp,
	setOpenList: setOpenListProp,
}: Props) {
	const [internalOpenList, internalSetOpenList] = useState<
		"from" | "to" | null
	>(null);
	const openList = openListProp !== undefined ? openListProp : internalOpenList;
	const setOpenList =
		setOpenListProp !== undefined ? setOpenListProp : internalSetOpenList;
	const [selectedOrigin, setSelectedOrigin] = useState<string | null>(
		initialFromStation || null,
	);
	const [selectedDestination, setSelectedDestination] = useState<string | null>(
		initialToStation || null,
	);
	// True on the server so the hint is in the first paint: it is the largest
	// text on the page, and adding it only after hydration made it the LCP.
	// Readers who dismissed it get it hidden before paint by a class the
	// layout's inline script sets from localStorage.
	const [showHint, setShowHint] = useState(true);
	const [availableDestinations, setAvailableDestinations] =
		useState<Station[]>(stations);
	const [isLoadingDestinations, setIsLoadingDestinations] = useState(false);
	const [isLocating, setIsLocating] = useState<boolean | null>(null);
	const [locationError, setLocationError] = useState<{
		type: "location" | "generic";
		message?: string;
	} | null>(null);
	const [isSwapping, setIsSwapping] = useState(false);
	const [swapRotation, setSwapRotation] = useState(0);
	const isSwappingRef = useRef(false);
	const lastSwapTimeRef = useRef(0);

	// Mobile accordion state
	// Expanded by default only without an origin, because then there is no board
	// On mobile: accordion auto-closes when "to" station is selected, not "from"
	// On desktop: accordion is always open via sm:collapse-open
	const [isStationSelectorExpanded, setIsStationSelectorExpanded] = useState(
		!initialFromStation,
	);

	// Follows once the picker has finished opening or closing, which takes 0.2 s
	const [wasExpandedAtRest, setWasExpandedAtRest] = useState(
		isStationSelectorExpanded,
	);
	const isPickerMoving = isStationSelectorExpanded !== wasExpandedAtRest;
	useEffect(() => {
		const timer = setTimeout(
			() => setWasExpandedAtRest(isStationSelectorExpanded),
			300,
		);
		return () => clearTimeout(timer);
	}, [isStationSelectorExpanded]);

	const headingRef = useRef<HTMLHeadingElement>(null);
	const barRef = useRef<HTMLDivElement>(null);
	const pickerRef = useRef<HTMLDivElement>(null);
	// The last move to another view; a new object each time runs the effect below
	const [move, setMove] = useState<{ isTrainChosen: boolean } | null>(null);
	const toInputRef = useRef<HTMLInputElement>(null);
	const prevDestinationRef = useRef<string | null>(null);
	const isFirstRunRef = useRef(true);
	const isFirstUrlRunRef = useRef(true);

	useLanguageChange();
	const attributeLang = useAttributeLanguage();
	const { hideSlowTrains, toggleHideSlowTrains } = useHideSlowTrains();

	// Smart accordion toggle logic
	useEffect(() => {
		// Skip the first run to avoid collapsing accordion on initial mount/restore
		if (isFirstRunRef.current) {
			isFirstRunRef.current = false;
			return;
		}

		// Ignore transient swaps to avoid flicker
		if (isSwapping) return;

		// On desktop the accordion is always open, so this matters on mobile only
		if (!selectedOrigin) {
			// Without an origin there is no board to make room for
			setIsStationSelectorExpanded(true);
		} else if (
			selectedDestination &&
			prevDestinationRef.current !== selectedDestination
		) {
			// Only close accordion when TO station is newly selected
			setIsStationSelectorExpanded(false);
		}

		// A destination chosen before the origin counts as new once there is one
		prevDestinationRef.current = selectedOrigin ? selectedDestination : null;
	}, [selectedOrigin, selectedDestination, isSwapping]);

	// Ensure dropdown opens when input is focused
	const handleInputFocus = useCallback(
		(type: "from" | "to") => {
			setOpenList(type);
		},
		[setOpenList],
	);

	useEffect(() => {
		setIsLocating(false);

		// Check if launched from PWA
		const urlParams = new URLSearchParams(window.location.search);
		const isPwaLaunch =
			urlParams.get("source") === "pwa" ||
			urlParams.get("source") === "shortcut";

		if (isPwaLaunch) {
			// If launched from PWA, restore last used route from localStorage
			const savedOrigin = getStoredValue("selectedOrigin");
			const savedDestination = getStoredValue("selectedDestination");

			if (savedOrigin) {
				setSelectedOrigin(savedOrigin);
				setIsStationSelectorExpanded(false);
				if (savedDestination && savedDestination !== savedOrigin) {
					setSelectedDestination(savedDestination);
					// Update URL to match the restored route
					window.history.replaceState(
						{},
						"",
						buildRoutePath(savedOrigin, savedDestination),
					);
				} else {
					window.history.replaceState(
						{},
						"",
						buildRoutePath(savedOrigin, null),
					);
				}
			}
		} else if (!initialFromStation && !initialToStation) {
			// Normal web launch with no route in the URL: restore the last one.
			// When the URL does name a station it is the source of truth — filling
			// the other end from storage would show a route the visitor did not
			// ask for, and a remembered station equal to the one in the URL would
			// produce a route from a station to itself.
			const savedOrigin = getStoredValue("selectedOrigin");
			const savedDestination = getStoredValue("selectedDestination");
			setSelectedOrigin(savedOrigin);
			setSelectedDestination(
				savedDestination === savedOrigin ? null : savedDestination,
			);
			setIsStationSelectorExpanded(!savedOrigin);
		}

		if (isLocalStorageAvailable()) {
			setShowHint(localStorage.getItem("hideDestinationHint") !== "true");
		} else {
			setShowHint(true);
		}
	}, [initialFromStation, initialToStation]);

	// The bar stays at the top of a phone's screen while the rest scrolls away
	// under it. This scrolls the picker, or the board when the picker is closed,
	// back to right below the bar. Any further would move the bar, and a second
	// tap in the same place would hit the site's top menu.
	const scrollToBar = useCallback(() => {
		// From sm up the bar does not stick, and the picker is above it
		if (window.matchMedia("(min-width: 40rem)").matches) return;
		if (!barRef.current || !pickerRef.current) return;
		const hiddenHeight =
			barRef.current.getBoundingClientRect().bottom -
			pickerRef.current.getBoundingClientRect().top;
		if (hiddenHeight > 0) {
			window.scrollBy({ top: -hiddenHeight, behavior: "instant" });
		}
	}, []);

	const handleNearestStation = useCallback(
		(nearestStation: { station: Station }) => {
			// The new board starts right under the bar
			scrollToBar();
			if (!selectedOrigin) {
				setSelectedOrigin(nearestStation.station.shortCode);
				setStoredValue("selectedOrigin", nearestStation.station.shortCode);
				// A destination can be chosen first; it must not equal the origin
				setSelectedDestination((current) =>
					current === nearestStation.station.shortCode ? null : current,
				);
			} else if (nearestStation.station.shortCode === selectedDestination) {
				const tempOrigin = selectedOrigin;
				setSelectedOrigin(selectedDestination);
				setSelectedDestination(tempOrigin);
				setStoredValue("selectedDestination", selectedOrigin);
				setStoredValue("selectedOrigin", selectedDestination);
			} else if (nearestStation.station.shortCode !== selectedOrigin) {
				setSelectedOrigin(nearestStation.station.shortCode);
				setStoredValue("selectedOrigin", nearestStation.station.shortCode);
			}
			// Make room for the board of the station that was found
			setOpenList(null);
			setIsStationSelectorExpanded(false);
		},
		[selectedOrigin, selectedDestination, setOpenList, scrollToBar],
	);

	// Memoize stations filter and reduce operations
	const findNearestStation = useCallback(
		(userLocation: { latitude: number; longitude: number }) => {
			return stations
				.filter(
					(station) => station.location.latitude && station.location.longitude,
				)
				.reduce(
					(nearest, station) => {
						const distance = calculateDistance(userLocation, {
							latitude: station.location.latitude,
							longitude: station.location.longitude,
						});
						return !nearest || distance < nearest.distance
							? { station, distance }
							: nearest;
					},
					null as { station: Station; distance: number } | null,
				);
		},
		[stations],
	);

	useEffect(() => {
		// Skip if we're currently swapping stations or if we just swapped recently
		const timeSinceLastSwap = Date.now() - lastSwapTimeRef.current;
		if (isSwappingRef.current || timeSinceLastSwap < 600) {
			return;
		}

		let cancelled = false;

		const fetchDestinations = async () => {
			if (selectedOrigin) {
				setIsLoadingDestinations(true);
				// Only an unknown code is dropped. A station can be missing from the
				// list below and still have trains: the list comes from the trains
				// nearest in time. The board says when no train runs.
				if (
					selectedDestination &&
					!stations.some((s) => s.shortCode === selectedDestination)
				) {
					setSelectedDestination(null);
					localStorage.removeItem("selectedDestination");
				}
				try {
					const destinations =
						await fetchTrainsLeavingFromStation(selectedOrigin);
					if (cancelled) return;
					setAvailableDestinations(destinations);
				} catch (error) {
					if (cancelled) return;
					console.error("Error fetching destinations:", error);
					setAvailableDestinations(stations);
				} finally {
					if (!cancelled) {
						setIsLoadingDestinations(false);
					}
				}
			} else {
				setAvailableDestinations(stations);
				// Clear any loading state left behind by a fetch that was
				// cancelled when the origin was cleared mid-flight
				setIsLoadingDestinations(false);
			}
		};

		fetchDestinations();

		return () => {
			cancelled = true;
		};
	}, [selectedOrigin, stations]);

	const destinationOptions = useMemo(() => {
		// The list has every station when the destinations could not be loaded
		const options = availableDestinations.filter(
			({ shortCode }) => shortCode !== selectedOrigin,
		);
		// The picker shows the name of the chosen station only when it is an option
		const isChosen = ({ shortCode }: Station) =>
			shortCode === selectedDestination;
		return options.some(isChosen)
			? options
			: [...stations.filter(isChosen), ...options];
	}, [availableDestinations, stations, selectedOrigin, selectedDestination]);

	const selectDestination = useCallback(
		/** null for all trains of the departure station */
		(code: string | null) => {
			// The board of the new route starts from the top. iOS has scrolled the
			// page to make room for its keyboard, or the reader has scrolled down to
			// a train. The browser saves the scroll position when the address
			// changes. Going to the top before that makes Back return to the top as
			// well, not to a place in a list that has not loaded yet.
			window.scrollTo({ top: 0, behavior: "instant" });
			setSelectedDestination(code);
			// Close the dropdown after selection
			setOpenList(null);
		},
		[setOpenList],
	);

	const handleDestinationClear = () => {
		selectDestination(null);
		// Make room for the board of the departure station
		setIsStationSelectorExpanded(!selectedOrigin);
		setMove({ isTrainChosen: false });
	};

	const handleTrainSelect = useCallback(
		(finalStop: string) => {
			selectDestination(finalStop);
			setMove({ isTrainChosen: true });
		},
		[selectDestination],
	);

	const handleLocationRequest = async () => {
		// Prevent multiple requests while locating
		if (isLocating) return;

		hapticLight();
		setLocationError(null); // Clear any previous errors

		if (!navigator.geolocation) {
			console.log("Geolocation not supported");
			hapticNotification();
			setLocationError({
				type: "location",
				message: t("locationUnsupported"),
			});
			return;
		}

		setIsLocating(true);
		try {
			const position = await new Promise<GeolocationPosition>(
				(resolve, reject) => {
					navigator.geolocation.getCurrentPosition(resolve, reject, {
						maximumAge: 0,
						timeout: 5000,
						enableHighAccuracy: true,
					});
				},
			);

			const userLocation = {
				latitude: position.coords.latitude,
				longitude: position.coords.longitude,
			};

			if (!isInFinland(userLocation)) {
				setLocationError({
					type: "location",
					message: t("locationOutsideFinland"),
				});
				return;
			}

			// Find the nearest station
			const nearestStation = findNearestStation(userLocation);

			console.log("Nearest station:", nearestStation);

			if (nearestStation) {
				handleNearestStation(nearestStation);
				setLocationError(null); // Clear error on success
			}
		} catch (error) {
			console.error("Location error:", error);
			hapticNotification();

			let errorMessage = t("locationErrorMessage");

			if (
				error &&
				typeof error === "object" &&
				"code" in error &&
				error.code === 1 // PERMISSION_DENIED
			) {
				errorMessage = t("locationBlocked");
			} else if (
				error &&
				typeof error === "object" &&
				"message" in error &&
				typeof error.message === "string"
			) {
				errorMessage = error.message;
			}

			setLocationError({
				type: "location",
				message: errorMessage,
			});
		} finally {
			setIsLocating(false);
		}
	};

	// Persist selections to localStorage on change
	useEffect(() => {
		if (selectedOrigin) {
			localStorage.setItem("selectedOrigin", selectedOrigin);
		} else {
			localStorage.removeItem("selectedOrigin");
		}
	}, [selectedOrigin]);

	useEffect(() => {
		if (selectedDestination) {
			localStorage.setItem("selectedDestination", selectedDestination);
		} else {
			localStorage.removeItem("selectedDestination");
		}
	}, [selectedDestination]);

	// Update URL when stations change
	useEffect(() => {
		if (typeof window === "undefined") return;

		// The page starts with the stations of its own address. After a launch from
		// the installed app the address is already that of the saved stations, but
		// the selection follows only in the next render: updating now would add an
		// empty page to the history.
		if (isFirstUrlRunRef.current) {
			isFirstUrlRunRef.current = false;
			return;
		}

		const urlParams = new URLSearchParams(window.location.search);
		const isPwaLaunch =
			urlParams.get("source") === "pwa" ||
			urlParams.get("source") === "shortcut";

		// Only update URL if not a PWA launch or if it's not the initial load
		if (!isPwaLaunch || document.visibilityState === "visible") {
			const newPath = buildRoutePath(selectedOrigin, selectedDestination);

			// Only update if the URL is different
			if (decodePath(window.location.pathname) !== newPath) {
				window.history.pushState({}, "", newPath);
			}
		}
	}, [selectedOrigin, selectedDestination]);

	// Handle browser back/forward buttons
	useEffect(() => {
		if (typeof window === "undefined") return;

		const handlePopState = () => {
			const pathParts = decodePath(window.location.pathname)
				.split("/")
				.filter(Boolean);
			const [fromStation, toStation] = pathParts;

			const originCode = resolveShortCode(stations, fromStation);
			if (originCode) {
				setSelectedOrigin(originCode);
				setStoredValue("selectedOrigin", originCode);
			} else {
				setSelectedOrigin(null);
				localStorage.removeItem("selectedOrigin");
			}

			const destinationCode = resolveShortCode(stations, toStation);
			if (destinationCode) {
				setSelectedDestination(destinationCode);
				setStoredValue("selectedDestination", destinationCode);
			} else {
				setSelectedDestination(null);
				localStorage.removeItem("selectedDestination");
			}

			// The same as when the page is loaded
			setOpenList(null);
			setIsStationSelectorExpanded(!originCode);
			setMove({ isTrainChosen: false });
		};

		window.addEventListener("popstate", handlePopState);
		return () => window.removeEventListener("popstate", handlePopState);
	}, [stations, setOpenList]);

	// An element that goes away with the old view takes the focus with it. On the
	// heading, the focus makes a screen reader say where the reader is now. No
	// focus at all counts too: Safari gives none to a link or button that is
	// tapped.
	useLayoutEffect(() => {
		if (!move) return;
		const focused = document.activeElement;
		// The fields are still there at this point, but about to be hidden. From
		// sm up the picker never closes.
		const isInClosedPicker =
			!isStationSelectorExpanded &&
			!window.matchMedia("(min-width: 40rem)").matches &&
			focused?.closest("#station-selector");
		if (
			move.isTrainChosen ||
			!focused ||
			focused === document.body ||
			isInClosedPicker
		) {
			headingRef.current?.focus({ preventScroll: true });
		}
	}, [move]);

	const handleOriginSelect = useCallback(
		(station: Station) => {
			setSelectedOrigin(station.shortCode);
			setStoredValue("selectedOrigin", station.shortCode);
			// Destinations for the new origin are fetched by the
			// selectedOrigin effect above.
			if (selectedDestination && selectedDestination !== station.shortCode) {
				return;
			}

			// Clear a destination that just became the origin, and ask for a new one
			setSelectedDestination(null);
			setOpenList("to");
			setIsStationSelectorExpanded(true);
			// Later, because the list that was just used takes the focus off its input
			setTimeout(() => {
				toInputRef.current?.focus();
			}, 0);
		},
		[selectedDestination, setOpenList],
	);

	const handleSwap = useCallback(async () => {
		if (!selectedOrigin || !selectedDestination) return;

		setSwapRotation((prev) => prev + 180);
		hapticMedium();
		// Set swapping flags and timestamp to prevent dropdown from showing
		setIsSwapping(true);
		isSwappingRef.current = true;
		lastSwapTimeRef.current = Date.now();
		setOpenList(null);

		// Use a short delay to allow UI to update before swapping
		setTimeout(() => {
			const temp = selectedOrigin;

			// Before the address changes: the browser saves the scroll position
			// then, and Back returns to the start of this board
			scrollToBar();
			setSelectedOrigin(selectedDestination);
			setSelectedDestination(temp);
			// Keep storage in sync for PWA restores
			if (selectedDestination) {
				localStorage.setItem("selectedOrigin", selectedDestination);
			} else {
				localStorage.removeItem("selectedOrigin");
			}
			if (temp) {
				localStorage.setItem("selectedDestination", temp);
			} else {
				localStorage.removeItem("selectedDestination");
			}

			// Update the URL state immediately after setting local state
			if (typeof window !== "undefined") {
				window.history.pushState(
					{},
					"",
					buildRoutePath(selectedDestination, temp),
				);
			}

			// If we had a selected destination, reset destinations to all stations
			if (selectedDestination) {
				setAvailableDestinations(stations);
			}
		}, 50);

		// After the swap, load destinations for the new origin
		setTimeout(async () => {
			if (selectedDestination) {
				setIsLoadingDestinations(true);
				try {
					const newDestinations =
						await fetchTrainsLeavingFromStation(selectedDestination);
					setAvailableDestinations(newDestinations);
				} catch (error) {
					console.error("Error loading destinations:", error);
					setAvailableDestinations(stations);
				} finally {
					setIsLoadingDestinations(false);
				}
			}
		}, 100);

		// Reset swapping flags after everything is complete
		setTimeout(() => {
			setIsSwapping(false);
			isSwappingRef.current = false;
		}, 150);
	}, [selectedOrigin, selectedDestination, stations, scrollToBar]);

	const handleTogglePicker = () => {
		hapticLight();
		const isScrolledAway = Boolean(
			barRef.current &&
				pickerRef.current &&
				pickerRef.current.getBoundingClientRect().bottom <
					barRef.current.getBoundingClientRect().bottom,
		);
		// When the picker closes, this leaves the board's first trains in view
		scrollToBar();
		// An open picker that is out of sight comes back instead of closing
		setIsStationSelectorExpanded(!isStationSelectorExpanded || isScrolledAway);
	};

	const selectedOriginStation = stations.find(
		(s) => s.shortCode === selectedOrigin,
	);
	const selectedDestinationStation = stations.find(
		(s) => s.shortCode === selectedDestination,
	);

	// Name the route in the heading so each generated page has a heading of
	// its own instead of the same generic one on all of them. A station without
	// a name shows its code.
	const originName =
		(selectedOriginStation &&
			getLocalizedStationName(
				selectedOriginStation.name,
				selectedOriginStation.shortCode,
			)) ||
		selectedOrigin;
	const destinationName =
		(selectedDestinationStation &&
			getLocalizedStationName(
				selectedDestinationStation.name,
				selectedDestinationStation.shortCode,
			)) ||
		selectedDestination;
	const heading = !originName
		? { prefix: "", title: t("h1title") }
		: destinationName
			? { prefix: t("h1Trains"), title: `${originName} → ${destinationName}` }
			: { prefix: t("h1DeparturesFrom"), title: originName };
	const hasRoute = Boolean(selectedOrigin && selectedDestination);

	// The selection changes without a page load, and routeInfo was built for
	// the page's own route only. Any other route, such as one restored on the
	// home page, gets its facts from the departure station's build-time file.
	const isPageRoute =
		selectedOrigin === (initialFromStation ?? null) &&
		selectedDestination === (initialToStation ?? null);
	const routeKey = `${selectedOrigin}-${selectedDestination}`;
	const [fetchedRouteInfo, setFetchedRouteInfo] = useState<{
		key: string;
		info: RouteInfoData | null;
	} | null>(null);
	useEffect(() => {
		if (isPageRoute || !selectedOrigin) return;
		let isCurrent = true;
		fetchRouteInfo(selectedOrigin, selectedDestination).then((info) => {
			if (isCurrent) {
				setFetchedRouteInfo({
					key: `${selectedOrigin}-${selectedDestination}`,
					info,
				});
			}
		});
		return () => {
			isCurrent = false;
		};
	}, [isPageRoute, selectedOrigin, selectedDestination]);
	const selectedRouteInfo = isPageRoute
		? routeInfo
		: fetchedRouteInfo?.key === routeKey
			? fetchedRouteInfo.info
			: null;
	// An unserved pair has no figures, and so no row
	const shownRouteInfo =
		selectedRouteInfo?.route || selectedRouteInfo?.station
			? selectedRouteInfo
			: null;

	return (
		<div
			className={[
				"flex flex-col w-full max-w-3xl mx-auto pb-[max(1rem,env(safe-area-inset-bottom))] sm:px-6 md:px-8 lg:px-12 sm:py-6 md:py-8",
				// A full screen high on phones, also with few trains. On a shorter
				// page, the bar would move from under the finger that just tapped it.
				selectedOrigin && "max-sm:min-h-lvh",
				// Browsers with scroll anchoring, such as Chrome on Android, keep the
				// rows in place when something above them grows. That would push the
				// opening picker off the screen. The rest of the time it is wanted:
				// the rows stay under the finger when the first train leaves.
				isPickerMoving && "max-sm:[overflow-anchor:none]",
			]
				.filter(Boolean)
				.join(" ")}
		>
			{/* z-60: the picker has z-50 while a list is open, and must still scroll
			    under the bar */}
			<div
				ref={barRef}
				className="max-sm:sticky max-sm:top-(--status-bar-space) max-sm:z-[60]"
			>
				<BoardHeader
					{...heading}
					headingRef={headingRef}
					isPickerOpen={isStationSelectorExpanded}
					onTogglePicker={handleTogglePicker}
					hasBoard={Boolean(selectedOrigin)}
					onSwap={hasRoute ? handleSwap : undefined}
					isSwapping={isSwapping}
					swapRotation={swapRotation}
				/>
			</div>

			{/* Station selector - collapsible on mobile, above the header from sm up */}
			<div
				ref={pickerRef}
				className={[
					"collapse sm:-order-1",
					isStationSelectorExpanded ? "collapse-open" : "collapse-close",
					"sm:collapse-open",
					// DaisyUI's .collapse sets `isolation: isolate`, so the dropdown's
					// own z-50 cannot escape this element. Lift the whole collapse
					// while a list is open, otherwise the board's rows (a later
					// sibling) paint over the dropdown.
					openList !== null && "z-50",
				]
					.filter(Boolean)
					.join(" ")}
			>
				{/* DaisyUI's .collapse-content sets `overflow: clip`, which cuts off
				    the station dropdown; clipping ignores z-index, so the collapse's
				    own z-50 cannot help. The selector is always open from sm up, and
				    on mobile only while a list is open — the rest of the time the
				    clipping is what keeps the collapsed content hidden. */}
				<div
					id="station-selector"
					className={[
						"collapse-content px-2 sm:px-0",
						"sm:overflow-visible",
						openList !== null && "overflow-visible",
					]
						.filter(Boolean)
						.join(" ")}
				>
					<div className="pt-3 space-y-4 sm:pt-0 sm:space-y-0 sm:grid sm:grid-cols-2 sm:gap-6">
						<div className="space-y-2">
							<h2
								id="label-from"
								className="text-lg sm:text-xl font-medium text-gray-900 dark:text-gray-100"
							>
								{t("from")}
							</h2>
							<div className="flex flex-row-reverse items-start gap-2">
								<button
									type="button"
									onClick={handleLocationRequest}
									className={`btn w-12 h-12 p-1 bg-[#8c4799] hover:bg-[#7a3f86] text-white border-[#8c4799] hover:border-[#7a3f86]
									disabled:opacity-50 disabled:cursor-not-allowed
									touch-manipulation select-none tooltip tooltip-bottom sm:tooltip-top
									shadow-brand-medium hover:shadow-brand-strong transition-[background-color,box-shadow] duration-200
									${isLocating ? "animate-pulse" : ""}`}
									aria-label={t("locate", attributeLang)}
									data-tip={t("locate", attributeLang)}
								>
									<svg
										className="w-7 h-7"
										fill="currentColor"
										viewBox="0 0 24 24"
										aria-hidden="true"
									>
										<path d="M12 2L4.5 20.29l.71.71L12 18l6.79 3 .71-.71L12 2z" />
									</svg>
								</button>
								<div className="flex-grow">
									<div className="h-full">
										<StationList
											stations={stations}
											onStationSelect={handleOriginSelect}
											selectedValue={selectedOrigin}
											isOpen={openList === "from"}
											onOpenChange={(isOpen) => {
												setOpenList(isOpen ? "from" : null);
											}}
											onFocus={() => handleInputFocus("from")}
											labelId="label-from"
										/>
									</div>
								</div>
							</div>
						</div>

						<div className="space-y-2">
							<h2
								id="label-to"
								className="text-lg sm:text-xl font-medium text-gray-900 dark:text-gray-100"
							>
								{t("to")}
							</h2>
							<div className="flex items-center gap-2">
								<div className="flex-grow">
									<div className="h-full">
										<StationList
											stations={destinationOptions}
											onStationSelect={(station) =>
												selectDestination(station.shortCode)
											}
											onClear={handleDestinationClear}
											emptyChoice={selectedOrigin ? t("allTrains") : undefined}
											selectedValue={selectedDestination}
											isOpen={openList === "to" && !isSwapping}
											onOpenChange={(isOpen) => {
												setOpenList(isOpen ? "to" : null);
											}}
											inputRef={toInputRef}
											onFocus={() => handleInputFocus("to")}
											isLoading={isLoadingDestinations && !isSwapping}
											labelId="label-to"
										/>
									</div>
								</div>
							</div>
							{showHint && (
								<div className="destination-hint flex items-center justify-between text-sm text-gray-500 dark:text-gray-300 mt-1">
									<p>{t("hint")}</p>
									<button
										type="button"
										onClick={() => {
											hapticLight();
											setShowHint(false);
											if (isLocalStorageAvailable()) {
												localStorage.setItem("hideDestinationHint", "true");
											}
										}}
										className="relative after:absolute after:-inset-[7px] btn btn-ghost btn-sm ml-2 mr-[7px] p-2 hover:bg-gray-100 active:bg-gray-200 dark:hover:bg-gray-700 dark:active:bg-gray-600 rounded-lg transition-all duration-150 touch-manipulation select-none active:scale-95"
										aria-label={t("closeHint", attributeLang)}
									>
										<svg
											xmlns="http://www.w3.org/2000/svg"
											width="16"
											height="16"
											viewBox="0 0 24 24"
											fill="none"
											stroke="currentColor"
											strokeWidth="2"
											strokeLinecap="round"
											strokeLinejoin="round"
										>
											<title>{t("closeHint")}</title>
											<line x1="18" y1="6" x2="6" y2="18" />
											<line x1="6" y1="6" x2="18" y2="18" />
										</svg>
									</button>
								</div>
							)}
						</div>

						{selectedDestination && (
							<label className="flex w-fit min-h-11 cursor-pointer select-none items-center gap-3 sm:col-span-2 dark:text-white">
								<input
									type="checkbox"
									className="checkbox checkbox-primary not-checked:border-base-content/60"
									checked={hideSlowTrains}
									onChange={toggleHideSlowTrains}
								/>
								{t("hideSlowTrains")}
							</label>
						)}

						{locationError && (
							<div className="sm:col-span-2 mt-4">
								<ErrorState
									type={locationError.type}
									message={locationError.message}
									onRetry={() => {
										setLocationError(null);
										handleLocationRequest();
									}}
									onDismiss={() => {
										setLocationError(null);
									}}
									showDismiss={true}
									className="bg-red-50 dark:bg-red-900/20 rounded-lg"
								/>
							</div>
						)}
					</div>
				</div>
			</div>

			{!selectedOrigin ? (
				<EmptyState
					onLocate={handleLocationRequest}
					isLocating={!!isLocating}
				/>
			) : selectedDestination ? (
				<RouteBoard
					stationCode={selectedOrigin}
					destinationCode={selectedDestination}
					stations={stations}
					hideSlowTrains={hideSlowTrains}
					key={`${selectedOrigin}-${selectedDestination}`}
				/>
			) : (
				<StationBoard
					stationCode={selectedOrigin}
					stations={stations}
					onSelectDestination={handleTrainSelect}
					key={selectedOrigin}
				/>
			)}

			{shownRouteInfo && selectedOriginStation && (
				<div className="mt-4 px-2 sm:px-0">
					<RouteInfo
						from={selectedOriginStation}
						to={selectedDestinationStation}
						route={shownRouteInfo.route}
						station={shownRouteInfo.station}
						lines={shownRouteInfo.lines}
						place={shownRouteInfo.place}
						ticket={shownRouteInfo.ticket}
						reverse={
							shownRouteInfo.hasReverse && selectedDestinationStation
								? {
										href: buildRoutePath(selectedDestination, selectedOrigin),
										from: selectedDestinationStation,
										to: selectedOriginStation,
									}
								: undefined
						}
					/>
				</div>
			)}
		</div>
	);
}
