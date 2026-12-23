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

// Never answers; only the request's own time limit ends it
const hang = (init?: RequestInit) =>
	new Promise<Response>((_, reject) => {
		init?.signal?.addEventListener("abort", () => reject(init.signal?.reason));
	});

type Answer = (init?: RequestInit) => Promise<Response>;

const serveByUrl = (answers: Record<string, Answer>, otherwise: Answer) => {
	fetchMock.mockImplementation((url, init) => {
		const match = Object.keys(answers).find((part) =>
			String(url).includes(part),
		);
		return (match ? answers[match] : otherwise)(init);
	});
};

const statusIsFine: Answer = async () => Response.json({ systems: [] });

// Answers the live-train requests with `liveTrains`, the status page with `status`
const serve = (liveTrains: Answer, status = statusIsFine) => {
	fetchMock.mockImplementation((url, init) =>
		String(url).startsWith("https://status.digitraffic.fi/")
			? status(init)
			: liveTrains(init),
	);
};

const callsTo = (part: string) =>
	fetchMock.mock.calls.filter(([url]) => String(url).includes(part));
const liveTrainCalls = () => callsTo("live-trains");
const statusCalls = () => callsTo("status.digitraffic.fi");

describe("fetchTrains", () => {
	let fetchTrains: typeof import("./api").fetchTrains;
	let getSaved: typeof import("./api").getSavedTrains;
	let fetchDestinations: typeof import("./api").fetchTrainsLeavingFromStation;
	let fetchStations: typeof import("./api").fetchStations;
	let fetchNotices: typeof import("./api").fetchActivePassengerMessages;

	const load = async (options?: Parameters<typeof fetchTrains>[2]) => {
		const request = fetchTrains("HKI", "KE", options);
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
		const api = await import("./api");
		fetchTrains = api.fetchTrains;
		getSaved = api.getSavedTrains;
		fetchDestinations = api.fetchTrainsLeavingFromStation;
		fetchStations = api.fetchStations;
		fetchNotices = api.fetchActivePassengerMessages;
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

	it("reuses a copy for only 30 seconds while a train's departure is not reported", async () => {
		await load();
		vi.setSystemTime(new Date("2026-12-22T10:30:30Z"));
		await load();
		const calls = liveTrainCalls().length;

		// `load` ends a minute after the answer
		await fetchTrains("HKI", "KE");

		expect(liveTrainCalls()).toHaveLength(calls + 1);
	});

	it("reuses a copy for only 30 seconds while a train is late by an unknown time", async () => {
		const [train] = trains;
		const [departure, arrival] = train.timeTableRows;
		const late = {
			...train,
			timeTableRows: [{ ...departure, unknownDelay: true }, arrival],
		};
		serve(async () => Response.json([late]));
		vi.setSystemTime(new Date("2026-12-22T11:00:00Z"));
		await load();

		// `load` ends a minute after the answer
		await fetchTrains("HKI", "KE");

		expect(liveTrainCalls()).toHaveLength(2);
	});

	it("gives the saved copy of a route, however old", async () => {
		expect(getSaved("HKI", "KE")).toBeNull();
		const { fetchedAt } = await load();
		await vi.advanceTimersByTimeAsync(60 * 60_000);

		const saved = getSaved("HKI", "KE");

		expect(saved?.trains.map((train) => train.trainNumber)).toEqual([1]);
		expect(saved?.fetchedAt).toBe(fetchedAt);
		expect(getSaved("KE", "HKI")).toBeNull();
	});

	it("asks the server when told to skip a fresh copy", async () => {
		const first = await load();

		const second = await load({ skipFreshCopy: true });

		expect(liveTrainCalls()).toHaveLength(2);
		expect(second.isFallback).toBe(false);
		expect(second.fetchedAt).toBeGreaterThan(first.fetchedAt);

		// The new answer is the copy from now on
		const third = await fetchTrains("HKI", "KE");
		expect(third.fetchedAt).toBe(second.fetchedAt);
		expect(liveTrainCalls()).toHaveLength(2);
	});

	it("falls back to the skipped copy after a network error", async () => {
		const first = await load();
		serve(() => Promise.reject(new TypeError("Failed to fetch")));

		const second = await load({ skipFreshCopy: true });

		expect(liveTrainCalls().length).toBeGreaterThan(1);
		expect(second.isFallback).toBe(true);
		expect(second.fetchedAt).toBe(first.fetchedAt);
		expect(second.trains.map((train) => train.trainNumber)).toEqual([1]);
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

	// Fails with a TimeoutError after four attempts, each with its own limit
	const expectHangToBeGivenUp = async (
		start: () => Promise<unknown>,
		calls = liveTrainCalls,
	) => {
		serve(hang);

		const request = start();
		const outcome = expect(request).rejects.toMatchObject({
			name: "TimeoutError",
		});
		await vi.advanceTimersByTimeAsync(9_999);
		expect(calls()[0][1]?.signal?.aborted).toBe(false);

		await vi.advanceTimersByTimeAsync(60_000);
		await outcome;
		const signals = calls().map(([, init]) => init?.signal);
		expect(new Set(signals).size).toBe(4);
		expect(signals.every((signal) => signal?.aborted)).toBe(true);
		expect(AbortSignal.timeout).toHaveBeenCalledWith(10_000);
	};

	it("gives up an attempt that hangs for 10 seconds", async () => {
		await expectHangToBeGivenUp(() => fetchTrains("HKI", "KE"));
	});

	it("gives up a hanging destination request too", async () => {
		await expectHangToBeGivenUp(() => fetchDestinations("HKI"));
	});

	it("gives up a hanging station list request too", async () => {
		await expectHangToBeGivenUp(
			() => fetchStations(),
			() => callsTo("graphql"),
		);
	});

	it("finds the destinations of three stations at once with no station list yet", async () => {
		const answerIn = (ms: number, body: unknown) => () =>
			new Promise<Response>((resolve) => {
				setTimeout(() => resolve(Response.json(body)), ms);
			});
		const kerava = {
			name: "Kerava asema",
			shortCode: "KE",
			location: [25, 60],
		};
		// Slow enough that all three requests run at the same time
		serveByUrl(
			{ graphql: answerIn(100, { data: { stations: [kerava] } }) },
			answerIn(2_000, trains),
		);

		const requests = ["HKI", "PSL", "TKL"].map(fetchDestinations);
		const settled = vi.fn();
		Promise.all(requests).then(settled, settled);
		await vi.advanceTimersByTimeAsync(60_000);

		expect(settled).toHaveBeenCalled();
		for (const destinations of await Promise.all(requests)) {
			expect(destinations.map(({ shortCode }) => shortCode)).toContain("KE");
		}

		// Nothing is left holding up later requests
		await expect(load()).resolves.toMatchObject({ isFallback: false });
	});

	it("works in browsers without AbortSignal.timeout", async () => {
		vi.stubGlobal("AbortSignal", {});
		serveByUrl(
			{
				graphql: async () => Response.json({ data: { stations: [] } }),
				"passenger-information": async () => Response.json([]),
				"status.digitraffic.fi": statusIsFine,
				"station/PSL": async () => new Response("broken", { status: 500 }),
			},
			async () => Response.json(trains),
		);

		const requests = Promise.allSettled([
			fetchTrains("HKI", "KE"),
			fetchDestinations("HKI"),
			fetchStations(),
			fetchNotices({ stationCodes: ["HKI"], generalOnly: true }),
			// Fails, so it asks for the status too
			fetchTrains("PSL", "HKI"),
		]);
		await vi.advanceTimersByTimeAsync(60_000);

		expect((await requests).map(({ status }) => status)).toEqual([
			...Array(4).fill("fulfilled"),
			"rejected",
		]);
		expect(callsTo("passenger-information")).toHaveLength(1);
		expect(statusCalls()).toHaveLength(1);
		for (const [, init] of fetchMock.mock.calls) {
			expect(init?.signal).toBeUndefined();
		}
	});

	it("marks an error after too many requests with its status", async () => {
		serve(async () => new Response("slow down", { status: 429 }));

		await expect(load()).rejects.toMatchObject({ status: 429 });
	});

	it("looks 2 hours back for late trains, and still a day ahead", async () => {
		await load();

		const [url] = liveTrainCalls()[0];
		const params = new URL(String(url)).searchParams;
		expect(params.get("startDate")).toBe("2026-12-22T08:00:00.000Z");
		expect(params.get("endDate")).toBe("2026-12-23T10:00:00.000Z");
		// The extra hour takes places from the evening's trains otherwise
		expect(params.get("limit")).toBe("125");
	});

	it("keeps a notice until it ends when asking again fails", async () => {
		const works = { id: "works", endValidity: "2026-12-31T00:00:00Z" };
		const over = { id: "over", endValidity: "2026-12-22T10:20:00Z" };
		serve(async () => Response.json([works, over]));
		const ask = async () => {
			const request = fetchNotices({
				stationCodes: ["HKI"],
				generalOnly: true,
			});
			await vi.advanceTimersByTimeAsync(60_000);
			return request;
		};
		expect(await ask()).toEqual([works, over]);

		// Long after the saved copy counts as fresh
		vi.setSystemTime(new Date("2026-12-22T10:30:00Z"));
		serve(() => Promise.reject(new TypeError("Failed to fetch")));
		const callsBefore = fetchMock.mock.calls.length;

		expect(await ask()).toEqual([works]);
		expect(fetchMock.mock.calls.length).toBeGreaterThan(callsBefore);
	});

	it("still loads trains when passenger notices hang", async () => {
		serveByUrl({ "passenger-information": hang }, async () =>
			Response.json(trains),
		);
		const notices = fetchNotices({
			stationCodes: ["HKI", "KE"],
			departureDates: ["2026-12-22", "2026-12-23"],
		});
		await vi.advanceTimersByTimeAsync(2_000);

		const request = fetchTrains("HKI", "KE");
		const settled = vi.fn();
		request.then(settled, settled);
		await vi.advanceTimersByTimeAsync(60_000);

		expect(settled).toHaveBeenCalled();
		await expect(request).resolves.toMatchObject({ isFallback: false });
		await expect(notices).resolves.toEqual([]);
		const signals = callsTo("passenger-information").map(
			([, init]) => init?.signal,
		);
		expect(new Set(signals).size).toBe(16);
	});

	it("returns the fallback copy when the status page hangs", async () => {
		await load();
		await vi.advanceTimersByTimeAsync(5 * 60_000);
		serve(() => Promise.reject(new TypeError("Failed to fetch")), hang);

		const request = fetchTrains("HKI", "KE");
		const settled = vi.fn();
		request.then(settled, settled);
		await vi.advanceTimersByTimeAsync(60_000);

		expect(settled).toHaveBeenCalled();
		await expect(request).resolves.toMatchObject({ isFallback: true });
		expect(AbortSignal.timeout).toHaveBeenCalledWith(5_000);
	});

	it("gives the original error when the status page hangs and there is no copy", async () => {
		serve(() => Promise.reject(new TypeError("Failed to fetch")), hang);

		const request = fetchTrains("HKI", "KE");
		const settled = vi.fn();
		request.then(settled, settled);
		await vi.advanceTimersByTimeAsync(60_000);

		expect(settled).toHaveBeenCalled();
		await expect(request).rejects.toThrow("Failed to fetch");

		// A status check that timed out is not remembered
		const next = fetchTrains("HKI", "KE");
		next.catch(() => {});
		await vi.advanceTimersByTimeAsync(60_000);
		expect(statusCalls()).toHaveLength(2);
	});
});
