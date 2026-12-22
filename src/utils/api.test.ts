import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const trains = [
	{
		trainNumber: 1,
		trainCategory: "Commuter",
		departureDate: "2026-12-22",
		timeTableRows: [
			{
				stationShortCode: "HKI",
				type: "DEPARTURE",
				trainStopping: true,
				commercialStop: true,
				scheduledTime: "2026-12-22T10:30:00.000Z",
			},
			{
				stationShortCode: "KE",
				type: "ARRIVAL",
				trainStopping: true,
				commercialStop: true,
				scheduledTime: "2026-12-22T10:45:00.000Z",
			},
		],
	},
];

const fetchMock = vi.fn<typeof fetch>();

// Answers the live-train requests with `liveTrains`; the status page is fine
const serve = (liveTrains: (init?: RequestInit) => Promise<Response>) => {
	fetchMock.mockImplementation((url, init) =>
		String(url).startsWith("https://status.digitraffic.fi")
			? Promise.resolve(Response.json({ systems: [] }))
			: liveTrains(init),
	);
};

const liveTrainCalls = () =>
	fetchMock.mock.calls.filter(([url]) => String(url).includes("live-trains"));

describe("fetchTrains", () => {
	let fetchTrains: typeof import("./api").fetchTrains;

	const load = async () => {
		const request = fetchTrains("HKI", "KE");
		request.catch(() => {});
		// Long enough for every retry and time limit
		await vi.advanceTimersByTimeAsync(60_000);
		return request;
	};

	beforeEach(async () => {
		vi.useFakeTimers();
		vi.setSystemTime(new Date("2026-12-22T10:00:00Z"));
		vi.spyOn(console, "log").mockImplementation(() => {});
		vi.spyOn(console, "error").mockImplementation(() => {});
		vi.stubGlobal("fetch", fetchMock);
		// The real one runs on a clock that fake timers cannot move
		vi.spyOn(AbortSignal, "timeout").mockImplementation((ms) => {
			const controller = new AbortController();
			setTimeout(
				() =>
					controller.abort(
						new DOMException("signal timed out", "TimeoutError"),
					),
				ms,
			);
			return controller.signal;
		});
		fetchMock.mockReset();
		serve(async () => Response.json(trains));
		// The caches are module state
		vi.resetModules();
		({ fetchTrains } = await import("./api"));
	});

	afterEach(() => {
		vi.useRealTimers();
		vi.unstubAllGlobals();
		vi.restoreAllMocks();
	});

	it("returns the trains with the time of the answer", async () => {
		const askedAt = Date.now();

		const result = await load();

		expect(result.trains.map((train) => train.trainNumber)).toEqual([1]);
		expect(result.isFallback).toBe(false);
		expect(result.fetchedAt).toBe(askedAt);
	});

	it("reuses a fresh copy with its own time", async () => {
		const first = await load();

		const second = await fetchTrains("HKI", "KE");

		expect(second.isFallback).toBe(false);
		expect(second.fetchedAt).toBe(first.fetchedAt);
		expect(liveTrainCalls()).toHaveLength(1);
	});

	it("returns isFallback true and the original fetchedAt after a network error", async () => {
		const first = await load();
		await vi.advanceTimersByTimeAsync(5 * 60_000);
		serve(() => Promise.reject(new TypeError("Failed to fetch")));

		const second = await load();

		expect(second.isFallback).toBe(true);
		expect(second.fetchedAt).toBe(first.fetchedAt);
		expect(second.trains.map((train) => train.trainNumber)).toEqual([1]);
	});

	it("gives up an attempt that hangs for 10 seconds", async () => {
		serve(
			(init) =>
				new Promise((_, reject) => {
					init?.signal?.addEventListener("abort", () =>
						reject(init.signal?.reason),
					);
				}),
		);

		const request = fetchTrains("HKI", "KE");
		const outcome = expect(request).rejects.toMatchObject({
			name: "TimeoutError",
		});
		await vi.advanceTimersByTimeAsync(9_999);
		expect(liveTrainCalls()[0][1]?.signal?.aborted).toBe(false);

		await vi.advanceTimersByTimeAsync(60_000);
		await outcome;
		const signals = liveTrainCalls().map(([, init]) => init?.signal);
		expect(new Set(signals).size).toBe(4);
		expect(signals.every((signal) => signal?.aborted)).toBe(true);
		expect(AbortSignal.timeout).toHaveBeenCalledWith(10_000);
	});
});
