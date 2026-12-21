/** @format */

import { useCallback, useEffect, useRef, useState } from "preact/hooks";
import EmptyState from "@/components/EmptyState";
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
import ErrorState from "./ErrorState";
import RouteInfo from "./RouteInfo";
import StationList from "./StationList";
import TrainList from "./TrainList";

interface Props {
	stations: Station[];
	initialFromStation?: string | null;
	initialToStation?: string | null;
	/**
	 * Build-time facts about the page's own route or station, shown in a row
	 * under the picker. They describe only the initial selection; for any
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
	// Expanded by default if either origin or destination is missing
	// On mobile: accordion auto-closes only when "to" station is selected
	// On desktop: accordion is always open via sm:collapse-open
	const [isStationSelectorExpanded, setIsStationSelectorExpanded] = useState(
		!initialFromStation || !initialToStation,
	);

	const toInputRef = useRef<HTMLInputElement>(null);
	const prevDestinationRef = useRef<string | null>(null);
	const isFirstRunRef = useRef(true);

	useLanguageChange();

	// Smart accordion toggle logic
	useEffect(() => {
		// Skip the first run to avoid collapsing accordion on initial mount/restore
		if (isFirstRunRef.current) {
			isFirstRunRef.current = false;
			return;
		}

		// Ignore transient swaps to avoid flicker
		if (isSwapping) return;

		// On mobile: only auto-collapse when TO station is newly selected
		// On desktop: accordion is always open, so this doesn't matter
		if (
			selectedDestination &&
			prevDestinationRef.current !== selectedDestination
		) {
			// Only close accordion when TO station is newly selected
			setIsStationSelectorExpanded(false);
		}
		// Auto-expand if no stations are selected
		else if (!selectedOrigin && !selectedDestination) {
			setIsStationSelectorExpanded(true);
		}

		// Update the previous destination reference
		prevDestinationRef.current = selectedDestination;
	}, [selectedOrigin, selectedDestination, isSwapping]);

	// Auto-focus "to" input when "from" is selected and "to" is empty
	useEffect(() => {
		if (selectedOrigin && !selectedDestination) {
			setOpenList("to");
			// Ensure accordion is expanded when user needs to select destination
			setIsStationSelectorExpanded(true);
			// Use setTimeout to ensure the input is rendered before focusing
			setTimeout(() => {
				toInputRef.current?.focus();
			}, 0);
		}
	}, [selectedOrigin, selectedDestination]);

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
				if (savedDestination) {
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
		}

		if (isLocalStorageAvailable()) {
			setShowHint(localStorage.getItem("hideDestinationHint") !== "true");
		} else {
			setShowHint(true);
		}
	}, [initialFromStation, initialToStation]);

	const handleNearestStation = useCallback(
		(nearestStation: { station: Station }) => {
			if (!selectedOrigin) {
				setSelectedOrigin(nearestStation.station.shortCode);
				setStoredValue("selectedOrigin", nearestStation.station.shortCode);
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
		},
		[selectedOrigin, selectedDestination],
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
				try {
					const destinations =
						await fetchTrainsLeavingFromStation(selectedOrigin);
					if (cancelled) return;
					setAvailableDestinations(destinations);

					// Only clear and focus if the current destination is not available in the new list
					if (
						selectedDestination &&
						!destinations.some((s) => s.shortCode === selectedDestination)
					) {
						setSelectedDestination(null);
						localStorage.removeItem("selectedDestination");
						setOpenList("to");
						setTimeout(() => {
							toInputRef.current?.focus();
						}, 0);
					}
				} catch (error) {
					if (cancelled) return;
					console.error("Error fetching destinations:", error);
					setAvailableDestinations(stations);
					// Also check availability against all stations if fetch fails
					if (
						selectedDestination &&
						!stations.some((s) => s.shortCode === selectedDestination)
					) {
						setSelectedDestination(null);
						localStorage.removeItem("selectedDestination");
						setOpenList("to");
						setTimeout(() => {
							toInputRef.current?.focus();
						}, 0);
					}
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

	const handleDestinationSelect = (station: Station) => {
		setSelectedDestination(station.shortCode);
		setStoredValue("selectedDestination", station.shortCode);
		// Close the dropdown after selection
		setOpenList(null);
	};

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
		};

		window.addEventListener("popstate", handlePopState);
		return () => window.removeEventListener("popstate", handlePopState);
	}, [stations]);

	const handleOriginSelect = useCallback(
		(station: Station) => {
			setSelectedOrigin(station.shortCode);
			setStoredValue("selectedOrigin", station.shortCode);
			// Clear a destination that just became the origin
			setSelectedDestination((current) =>
				current === station.shortCode ? null : current,
			);
			setOpenList("to");
			// Destinations for the new origin are fetched by the
			// selectedOrigin effect above.
		},
		[setOpenList],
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
	}, [selectedOrigin, selectedDestination, stations]);

	// Find selected stations for summary
	const selectedOriginStation = stations.find(
		(s) => s.shortCode === selectedOrigin,
	);
	const selectedDestinationStation = stations.find(
		(s) => s.shortCode === selectedDestination,
	);

	// Name the route in the heading so each generated page has a heading of
	// its own instead of the same generic one on all of them.
	const originName = selectedOriginStation
		? getLocalizedStationName(
				selectedOriginStation.name,
				selectedOriginStation.shortCode,
			)
		: null;
	const destinationName = selectedDestinationStation
		? getLocalizedStationName(
				selectedDestinationStation.name,
				selectedDestinationStation.shortCode,
			)
		: null;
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

	// The station names are one inline-block, so a heading too long for a
	// phone breaks before them instead of leaving one name alone on a line.
	const headingPrefix = destinationName ? t("h1Trains") : t("h1DeparturesFrom");
	const heading = originName ? (
		<>
			{headingPrefix}{" "}
			<span className="inline-block">
				{destinationName ? `${originName} → ${destinationName}` : originName}
			</span>
		</>
	) : (
		t("h1title")
	);

	return (
		<div className="w-full max-w-3xl mx-auto px-2 sm:px-6 md:px-8 lg:px-12 py-2 sm:py-6 md:py-8">
			<h1 className="text-xl min-[390px]:text-2xl sm:text-3xl font-bold mb-6 text-center text-balance dark:text-white">
				{heading}
			</h1>

			{/* Mobile compact header with toggle and action buttons */}
			<div className="sm:hidden mb-4">
				<div className="flex items-center gap-2 min-w-0">
					<button
						type="button"
						onClick={() =>
							setIsStationSelectorExpanded(!isStationSelectorExpanded)
						}
						className={`relative flex-grow normal-case justify-between p-4 min-h-[80px] min-w-0 rounded-lg border transition-all duration-200 ${
							isStationSelectorExpanded
								? "bg-base-100 border-base-300 shadow-sm"
								: "bg-base-200 hover:bg-base-300 border-base-300 hover:border-base-400 shadow-brand-soft hover:shadow-brand-medium"
						}`}
						aria-expanded={isStationSelectorExpanded}
						aria-controls="station-selector"
					>
						<div className="text-left flex-grow min-w-0 overflow-hidden">
							{selectedOrigin && selectedDestination ? (
								<div className="flex items-center gap-3 min-w-0">
									<div className="flex-grow min-w-0">
										<div className="font-bold text-lg min-[390px]:text-xl leading-tight truncate">
											{selectedOriginStation
												? getLocalizedStationName(
														selectedOriginStation.name,
														selectedOriginStation.shortCode,
													)
												: selectedOrigin}
										</div>
										{selectedOriginStation && (
											<div className="text-sm opacity-70 leading-tight truncate">
												{selectedOrigin}
											</div>
										)}
									</div>
									<svg
										className="w-10 h-10 flex-shrink-0 opacity-60"
										fill="none"
										stroke="currentColor"
										viewBox="0 0 24 24"
									>
										<title>Route direction</title>
										<path
											strokeLinecap="round"
											strokeLinejoin="round"
											strokeWidth="2"
											d="M17 8l4 4m0 0l-4 4m4-4H3"
										/>
									</svg>
									<div className="flex-grow text-right min-w-0">
										<div className="font-bold text-lg min-[390px]:text-xl leading-tight truncate">
											{selectedDestinationStation
												? getLocalizedStationName(
														selectedDestinationStation.name,
														selectedDestinationStation.shortCode,
													)
												: selectedDestination}
										</div>
										{selectedDestinationStation && (
											<div className="text-sm opacity-70 leading-tight truncate">
												{selectedDestination}
											</div>
										)}
									</div>
								</div>
							) : (
								<div className="font-medium text-base">
									{t("selectStations")}
								</div>
							)}
						</div>
						{/* Center-bottom caret when collapsed (mobile) */}
						{!isStationSelectorExpanded && (
							<div className="absolute left-1/2 -translate-x-1/2 bottom-2 w-5 h-5 flex items-center justify-center sm:hidden pointer-events-none">
								<svg
									className="w-5 h-5"
									fill="none"
									stroke="currentColor"
									viewBox="0 0 24 24"
								>
									<title>Toggle station selector</title>
									<path
										strokeLinecap="round"
										strokeLinejoin="round"
										strokeWidth="2"
										d="M19 9l-7 7-7-7"
									/>
								</svg>
							</div>
						)}
					</button>

					{/* Swap button on the same row */}
					{selectedOrigin && selectedDestination && (
						<button
							type="button"
							onClick={handleSwap}
							disabled={!selectedOrigin || !selectedDestination || isSwapping}
							className="btn w-12 h-12 p-1 flex-shrink-0 bg-[#8c4799] hover:bg-[#7a3f86] text-white border-[#8c4799] hover:border-[#7a3f86]
						disabled:opacity-50 disabled:cursor-not-allowed
						touch-manipulation select-none tooltip tooltip-top
						shadow-brand-medium hover:shadow-brand-strong transition-[background-color,box-shadow] duration-200"
							data-tip={t("swapDirection")}
							aria-label={t("swapDirection")}
						>
							<svg
								className="w-6 h-6"
								style={{
									transform: `rotate(${swapRotation}deg)`,
									transition: "transform 300ms var(--ease-spring)",
								}}
								fill="none"
								stroke="currentColor"
								viewBox="0 0 24 24"
								aria-hidden="true"
							>
								<path
									strokeLinecap="round"
									strokeLinejoin="round"
									strokeWidth="2"
									d="M8 7h12m0 0l-4-4m4 4l-4 4m0 6H4m0 0l4 4m-4-4l4-4"
								/>
							</svg>
						</button>
					)}
				</div>
			</div>

			{/* Station selector - collapsible on mobile */}
			<div
				className={[
					"collapse",
					isStationSelectorExpanded ? "collapse-open" : "collapse-close",
					"sm:collapse-open",
					// DaisyUI's .collapse sets `isolation: isolate`, so the dropdown's
					// own z-50 cannot escape this element. Lift the whole collapse
					// while a list is open, otherwise the mobile refresh progress bar
					// in TrainList (a later sibling) paints over the dropdown.
					openList !== null && "z-50",
					!isStationSelectorExpanded &&
						"bg-base-100 border border-base-300 rounded-lg shadow-sm sm:border-0 sm:bg-transparent",
				]
					.filter(Boolean)
					.join(" ")}
			>
				{/* Upward caret when expanded (mobile) - clickable to close */}

				{/* DaisyUI's .collapse-content sets `overflow: clip`, which cuts off
				    the station dropdown; clipping ignores z-index, so the collapse's
				    own z-50 cannot help. The selector is always open from sm up, and
				    on mobile only while a list is open — the rest of the time the
				    clipping is what keeps the collapsed content hidden. */}
				<div
					id="station-selector"
					className={[
						"collapse-content px-0",
						"sm:overflow-visible",
						openList !== null && "overflow-visible",
					]
						.filter(Boolean)
						.join(" ")}
				>
					<div className="space-y-4 sm:space-y-0 sm:grid sm:grid-cols-2 sm:gap-6">
						<div className="space-y-2">
							<h2
								id="label-from"
								className="text-lg sm:text-xl font-medium text-gray-900 dark:text-gray-100"
							>
								{t("from")}
							</h2>
							<div className="flex flex-row-reverse items-start gap-2">
								<div className="flex">
									<button
										type="button"
										onClick={handleLocationRequest}
										className={`btn w-12 h-12 p-1 bg-[#8c4799] hover:bg-[#7a3f86] text-white border-[#8c4799] hover:border-[#7a3f86]
									disabled:opacity-50 disabled:cursor-not-allowed
									touch-manipulation select-none tooltip tooltip-bottom sm:tooltip-top
									shadow-brand-medium hover:shadow-brand-strong transition-[background-color,box-shadow] duration-200 rounded-r-none
									${isLocating ? "animate-pulse" : ""}`}
										aria-label={t("locate")}
										data-tip={t("locate")}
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
									{/* Divider */}
									<div className="hidden sm:block w-px h-12 bg-white/20" />
									{/* Swap button hidden on mobile since it's available inline above */}
									<button
										type="button"
										onClick={handleSwap}
										disabled={
											!selectedOrigin || !selectedDestination || isSwapping
										}
										className="hidden sm:flex btn w-12 h-12 p-1 items-center justify-center bg-[#8c4799] hover:bg-[#7a3f86] text-white border-[#8c4799] hover:border-[#7a3f86]
						disabled:opacity-50 disabled:cursor-not-allowed
						touch-manipulation select-none tooltip tooltip-bottom sm:tooltip-top
						shadow-brand-medium hover:shadow-brand-strong transition-[background-color,box-shadow] duration-200 rounded-l-none"
										data-tip={t("swapDirection")}
										aria-label={t("swapDirection")}
									>
										<svg
											className="w-6 h-6"
											style={{
												transform: `rotate(${swapRotation}deg)`,
												transition: "transform 300ms var(--ease-spring)",
											}}
											fill="none"
											stroke="currentColor"
											viewBox="0 0 24 24"
											aria-hidden="true"
										>
											<path
												strokeLinecap="round"
												strokeLinejoin="round"
												strokeWidth="2"
												d="M8 7h12m0 0l-4-4m4 4l-4 4m0 6H4m0 0l4 4m-4-4l4-4"
											/>
										</svg>
									</button>
								</div>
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
											stations={availableDestinations}
											onStationSelect={handleDestinationSelect}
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
										className="relative after:absolute after:-inset-1.5 btn btn-ghost btn-sm ml-2 p-2 hover:bg-gray-100 active:bg-gray-200 dark:hover:bg-gray-700 dark:active:bg-gray-600 rounded-lg transition-all duration-150 touch-manipulation select-none active:scale-95"
										aria-label={t("closeHint")}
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

					{/* Center-bottom caret when expanded (mobile) - clickable to close */}
					{isStationSelectorExpanded && (
						<div className="sm:hidden flex justify-center mt-2">
							<button
								type="button"
								onClick={() => {
									hapticLight();
									setIsStationSelectorExpanded(false);
								}}
								className="w-8 h-8 flex items-center justify-center text-gray-600 dark:text-gray-400 hover:text-gray-800 dark:hover:text-gray-200 hover:bg-gray-100 dark:hover:bg-gray-700 rounded-full transition-all duration-200 touch-manipulation select-none"
								aria-label={t("closeStationSelector")}
							>
								<svg
									className="w-5 h-5 rotate-180"
									fill="none"
									stroke="currentColor"
									viewBox="0 0 24 24"
								>
									<title>Close station selector</title>
									<path
										strokeLinecap="round"
										strokeLinejoin="round"
										strokeWidth="2"
										d="M19 9l-7 7-7-7"
									/>
								</svg>
							</button>
						</div>
					)}
				</div>
			</div>

			{shownRouteInfo && selectedOriginStation && (
				<div className="mt-4">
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

			{selectedOrigin && selectedDestination ? (
				<div className="mt-6">
					<TrainList
						stationCode={selectedOrigin}
						destinationCode={selectedDestination}
						stations={stations}
						key={`${selectedOrigin}-${selectedDestination}`}
					/>
				</div>
			) : (
				<EmptyState
					hasOrigin={!!selectedOrigin}
					onLocate={handleLocationRequest}
					isLocating={!!isLocating}
				/>
			)}
		</div>
	);
}
