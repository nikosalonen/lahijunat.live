import { useCallback, useEffect, useRef, useState } from "preact/hooks";
import type { Train } from "../types";
import type { ServiceStatusInfo, TrainsResult } from "../utils/api";
import { REFRESH_INTERVALS } from "../utils/refreshInterval";
import { showToast } from "../utils/toast";
import { t } from "../utils/translations";

export const OLD_DATA_MS = 120_000;
// A refresh running this long is not about to replace old data
const SLOW_REFRESH_MS = 5_000;
const TIME_UPDATE_INTERVAL = 1000;

export interface LoadError {
	type: "network" | "api" | "rateLimit" | "serviceDown" | "generic";
	message?: string;
	serviceStatus?: ServiceStatusInfo;
}

/** What browsers call an error when no answer comes. */
const NETWORK_ERROR_NAMES = ["TypeError", "TimeoutError", "AbortError"];

function toLoadError(err: unknown): LoadError {
	if (!(err instanceof Error)) return { type: "generic" };

	const { name, status, serviceStatus } = err as Error & {
		status?: number;
		serviceStatus?: ServiceStatusInfo;
	};
	if (serviceStatus?.isDown) {
		return {
			type: "serviceDown",
			message: serviceStatus.issues[0]?.title,
			serviceStatus,
		};
	}

	// Error texts are in English and differ between browsers, so they neither
	// decide the type nor reach the reader, who gets the type's translated text
	if (NETWORK_ERROR_NAMES.includes(name)) return { type: "network" };
	return { type: status === 429 ? "rateLimit" : "api" };
}

export interface LoadOptions {
	/** The reader asked for this load, so a saved copy is not enough. */
	isManual: boolean;
}

interface Args {
	/** A new function loads at once, so keep its identity stable. */
	load: (options: LoadOptions) => Promise<TrainsResult>;
	getInterval: (trains: Train[], now: Date) => number;
	/** A new value refreshes now. */
	refreshSignal: number;
	/** What to show while the first load runs. Read once. */
	getSaved?: () => TrainsResult | null;
}

/**
 * Loads live trains, polls while the page is visible and tells when the trains
 * on screen are old.
 */
export function useLiveTrains({
	load,
	getInterval,
	refreshSignal,
	getSaved,
}: Args) {
	const [data, setData] = useState(() => {
		const saved = getSaved?.();
		return {
			trains: saved?.trains ?? ([] as Train[]),
			status: (saved ? "ready" : "loading") as "loading" | "ready" | "error",
			error: null as LoadError | null,
			fetchedAt: saved?.fetchedAt ?? null,
			answeredAt: saved?.fetchedAt ?? null,
			lastRefreshFailed: false,
			isFull: saved?.isFull ?? false,
		};
	});
	const [now, setNow] = useState(new Date());
	const [intervalMs, setIntervalMs] = useState<number>(
		REFRESH_INTERVALS.MEDIUM,
	);
	const intervalRef = useRef<number>(REFRESH_INTERVALS.MEDIUM);
	const [refreshStartedAt, setRefreshStartedAt] = useState(() => Date.now());
	const [isRefreshing, setIsRefreshing] = useState(false);
	const [isPageVisible, setIsPageVisible] = useState(() => {
		if (typeof document === "undefined") {
			return true;
		}
		return document.visibilityState === "visible";
	});

	// The request whose answer counts; null when none is running
	const runningRef = useRef<symbol | null>(null);
	// The reader asked for a refresh while another load was running
	const isManualWaitingRef = useRef(false);
	const getIntervalRef = useRef(getInterval);
	getIntervalRef.current = getInterval;

	// A new load function or unmounting makes the running answer irrelevant
	useEffect(() => {
		return () => {
			runningRef.current = null;
			isManualWaitingRef.current = false;
		};
	}, [load]);

	const runLoad = useCallback(
		async function runLoad(options: LoadOptions) {
			if (runningRef.current) {
				console.debug("[useLiveTrains] Skipping overlapping refresh");
				if (options.isManual) isManualWaitingRef.current = true;
				return;
			}
			const request = Symbol();
			runningRef.current = request;
			const startedAt = Date.now();
			let hasNewData = false;
			// The trains stay on screen, so without this a tap would seem to do nothing
			const tellIfManual = () => {
				if (options.isManual) showToast(t("refreshFailed"), "warning");
			};
			setRefreshStartedAt(startedAt);
			setIsRefreshing(true);

			try {
				const {
					trains,
					fetchedAt,
					isFallback,
					isFull = false,
				} = await load(options);
				if (runningRef.current !== request) return;

				hasNewData = !isFallback && fetchedAt >= startedAt;
				if (isFallback) tellIfManual();
				const answeredAt = new Date();
				setNow(answeredAt);

				const nextInterval = getIntervalRef.current(trains, answeredAt);
				if (nextInterval !== intervalRef.current) {
					console.log(
						`[useLiveTrains] Adaptive refresh: ${nextInterval / 1000}s`,
					);
					intervalRef.current = nextInterval;
					setIntervalMs(nextInterval);
				}

				setData((prev) => ({
					trains,
					status: "ready",
					error: null,
					fetchedAt,
					answeredAt: answeredAt.getTime(),
					// A reused copy is no proof that the network works again
					lastRefreshFailed:
						isFallback ||
						(prev.lastRefreshFailed && fetchedAt <= (prev.fetchedAt ?? 0)),
					isFull,
				}));
			} catch (err) {
				if (runningRef.current !== request) return;
				console.error("Error loading trains:", err);
				tellIfManual();

				setData((prev) =>
					prev.status === "ready"
						? { ...prev, lastRefreshFailed: true }
						: { ...prev, status: "error", error: toLoadError(err) },
				);
			} finally {
				if (runningRef.current === request) {
					runningRef.current = null;
					setIsRefreshing(false);
					const isManualWaiting = isManualWaitingRef.current;
					isManualWaitingRef.current = false;
					if (isManualWaiting && !hasNewData) void runLoad({ isManual: true });
				}
			}
		},
		[load],
	);
	const refresh = useCallback(() => runLoad({ isManual: true }), [runLoad]);

	useEffect(() => {
		if (typeof document === "undefined") {
			return;
		}
		const handleVisibilityChange = () => {
			setIsPageVisible(document.visibilityState === "visible");
		};
		document.addEventListener("visibilitychange", handleVisibilityChange);
		return () => {
			document.removeEventListener("visibilitychange", handleVisibilityChange);
		};
	}, []);

	useEffect(() => {
		let refreshTimeout: ReturnType<typeof setTimeout> | undefined;
		let cancelled = false;
		const getTimeUntilNextUpdate = () => {
			const msIntoInterval = Date.now() % intervalRef.current;
			return intervalRef.current - msIntoInterval;
		};

		const scheduleRefresh = (delay: number) => {
			refreshTimeout = setTimeout(async () => {
				if (cancelled) {
					return;
				}
				try {
					await runLoad({ isManual: false });
				} finally {
					if (!cancelled) {
						scheduleRefresh(intervalRef.current);
					}
				}
			}, delay);
		};

		if (isPageVisible) {
			void runLoad({ isManual: false });
			scheduleRefresh(getTimeUntilNextUpdate());
		}

		return () => {
			cancelled = true;
			if (refreshTimeout) {
				clearTimeout(refreshTimeout);
			}
		};
	}, [runLoad, isPageVisible]);

	const seenSignalRef = useRef(refreshSignal);
	useEffect(() => {
		if (seenSignalRef.current === refreshSignal) return;
		seenSignalRef.current = refreshSignal;
		void refresh();
	}, [refreshSignal, refresh]);

	useEffect(() => {
		if (!isPageVisible) {
			return;
		}
		setNow(new Date());
		const interval = setInterval(() => {
			setNow(new Date());
		}, TIME_UPDATE_INTERVAL);
		return () => {
			clearInterval(interval);
		};
	}, [isPageVisible]);

	const { trains, status, error, fetchedAt, lastRefreshFailed, isFull } = data;
	const isSlowRefresh =
		isRefreshing && now.getTime() - refreshStartedAt > SLOW_REFRESH_MS;
	const isOld =
		fetchedAt !== null &&
		now.getTime() - fetchedAt > OLD_DATA_MS &&
		(lastRefreshFailed || isSlowRefresh);
	// Not counted from `fetchedAt`: a poll can get a saved copy that is up to 2
	// minutes old, and the next poll still comes a full interval after that. The
	// 10 seconds are for its answer to arrive.
	const isRecent =
		data.answeredAt !== null &&
		now.getTime() - data.answeredAt <=
			Math.max(OLD_DATA_MS, intervalMs + 10_000);

	return {
		trains,
		now,
		status,
		error,
		fetchedAt,
		isOld,
		/** False when the app comes back after a while, until the next answer. */
		isRecent,
		/** The last answer was cut off, so there are more trains to ask for. */
		isFull,
		refreshStartedAt,
		intervalMs,
		isPageVisible,
		refresh,
	};
}
