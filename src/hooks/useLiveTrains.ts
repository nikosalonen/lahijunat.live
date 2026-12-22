import { useCallback, useEffect, useRef, useState } from "preact/hooks";
import type { Train } from "../types";
import type { ServiceStatusInfo, TrainsResult } from "../utils/api";
import { REFRESH_INTERVALS } from "../utils/refreshInterval";

export const OLD_DATA_MS = 120_000;
// A refresh running this long is not about to replace old data
const SLOW_REFRESH_MS = 5_000;
const TIME_UPDATE_INTERVAL = 1000;

export interface LoadError {
	type:
		| "network"
		| "api"
		| "notFound"
		| "rateLimit"
		| "serviceDown"
		| "generic";
	message?: string;
	serviceStatus?: ServiceStatusInfo;
}

function toLoadError(err: unknown): LoadError {
	if (!(err instanceof Error)) return { type: "generic" };

	const { serviceStatus } = err as Error & {
		serviceStatus?: ServiceStatusInfo;
	};
	if (serviceStatus?.isDown) {
		return {
			type: "serviceDown",
			message: serviceStatus.issues[0]?.title,
			serviceStatus,
		};
	}

	const message = err.message.toLowerCase();
	let type: LoadError["type"] = "generic";
	if (
		err.name === "TimeoutError" ||
		message.includes("network") ||
		message.includes("fetch")
	) {
		type = "network";
	} else if (message.includes("rate limit") || message.includes("too many")) {
		type = "rateLimit";
	} else if (message.includes("not found") || message.includes("404")) {
		type = "notFound";
	} else if (message.includes("api") || message.includes("server")) {
		type = "api";
	}
	// The browser's network messages are English jargon; show our own text
	return type === "network" ? { type } : { type, message: err.message };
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
}

/**
 * Loads live trains, polls while the page is visible and tells when the trains
 * on screen are old.
 */
export function useLiveTrains({ load, getInterval, refreshSignal }: Args) {
	const [data, setData] = useState({
		trains: [] as Train[],
		status: "loading" as "loading" | "ready" | "error",
		error: null as LoadError | null,
		fetchedAt: null as number | null,
		lastRefreshFailed: false,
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
	const getIntervalRef = useRef(getInterval);
	getIntervalRef.current = getInterval;

	// A new load function or unmounting makes the running answer irrelevant
	useEffect(() => {
		return () => {
			runningRef.current = null;
		};
	}, [load]);

	const runLoad = useCallback(
		async (options: LoadOptions) => {
			if (runningRef.current) {
				console.debug("[useLiveTrains] Skipping overlapping refresh");
				return;
			}
			const request = Symbol();
			runningRef.current = request;
			setRefreshStartedAt(Date.now());
			setIsRefreshing(true);

			try {
				const { trains, fetchedAt, isFallback } = await load(options);
				if (runningRef.current !== request) return;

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
					// A reused copy is no proof that the network works again
					lastRefreshFailed:
						isFallback ||
						(prev.lastRefreshFailed && fetchedAt <= (prev.fetchedAt ?? 0)),
				}));
			} catch (err) {
				if (runningRef.current !== request) return;
				console.error("Error loading trains:", err);

				setData((prev) =>
					prev.status === "ready"
						? { ...prev, lastRefreshFailed: true }
						: { ...prev, status: "error", error: toLoadError(err) },
				);
			} finally {
				if (runningRef.current === request) {
					runningRef.current = null;
					setIsRefreshing(false);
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

	const { trains, status, error, fetchedAt, lastRefreshFailed } = data;
	const isSlowRefresh =
		isRefreshing && now.getTime() - refreshStartedAt > SLOW_REFRESH_MS;
	const isOld =
		fetchedAt !== null &&
		now.getTime() - fetchedAt > OLD_DATA_MS &&
		(lastRefreshFailed || isSlowRefresh);

	return {
		trains,
		now,
		status,
		error,
		fetchedAt,
		isOld,
		refreshStartedAt,
		intervalMs,
		isPageVisible,
		refresh,
	};
}
