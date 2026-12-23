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

const giveTrains: Answer = async () => Response.json(trains);
const loseConnection: Answer = () =>
	Promise.reject(new TypeError("Failed to fetch"));
const refuseTooMany: Answer = async () =>
	new Response("slow down", { status: 429 });

// Answers after `ms`, unless the request's own time limit ends it first
const answerAfter =
	(ms: number, answer: Answer): Answer =>
	(init) =>
		Promise.race([
			new Promise((resolve) => setTimeout(resolve, ms)).then(() =>
				answer(init),
			),
			hang(init),
		]);

// One answer for each try; the last one repeats
const inTurn = (...answers: Answer[]): Answer => {
	let tries = 0;
	return (init) => answers[Math.min(tries++, answers.length - 1)](init);
};

const setVisibility = (state: DocumentVisibilityState) => {
	Object.defineProperty(document, "visibilityState", {
		configurable: true,
		value: state,
	});
	document.dispatchEvent(new Event("visibilitychange"));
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
	let fetchDepartures: typeof import("./api").fetchStationDepartures;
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
		fetchDepartures = api.fetchStationDepartures;
		fetchNotices = api.fetchActivePassengerMessages;
	});

	afterEach(() => {
		vi.useRealTimers();
		vi.unstubAllGlobals();
		vi.restoreAllMocks();
		Reflect.deleteProperty(document, "visibilityState");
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

	// Fails with a TimeoutError once every attempt has used up its own limit
	const expectHangToBeGivenUp = async (
		start: () => Promise<unknown>,
		{ calls = liveTrainCalls, limitMs = 10_000, attempts = 4 } = {},
	) => {
		serve(hang);

		const request = start();
		const outcome = expect(request).rejects.toMatchObject({
			name: "TimeoutError",
		});
		await vi.advanceTimersByTimeAsync(limitMs - 1);
		expect(calls()[0][1]?.signal?.aborted).toBe(false);

		await vi.advanceTimersByTimeAsync(60_000);
		await outcome;
		const signals = calls().map(([, init]) => init?.signal);
		expect(new Set(signals).size).toBe(attempts);
		expect(signals.every((signal) => signal?.aborted)).toBe(true);
		expect(AbortSignal.timeout).toHaveBeenCalledWith(limitMs);
	};
	const boardRequest = { limitMs: 20_000, attempts: 2 };

	it("gives up a route request that hangs for 20 seconds, twice", async () => {
		await expectHangToBeGivenUp(() => fetchTrains("HKI", "KE"), boardRequest);
	});

	it("waits for a slow answer instead of asking again", async () => {
		serve(answerAfter(19_000, giveTrains));

		await expect(load()).resolves.toMatchObject({ isFallback: false });
		expect(liveTrainCalls()).toHaveLength(1);
	});

	it.each([
		["a lost connection", loseConnection],
		["too many requests", refuseTooMany],
	])(
		"after %s, still tries again when a route request hangs",
		async (_, failure) => {
			serve(inTurn(failure, hang, giveTrains));

			await expect(load()).resolves.toMatchObject({ isFallback: false });
			expect(liveTrainCalls()).toHaveLength(3);
		},
	);

	it.each([
		["a lost connection and two hangs", inTurn(loseConnection, hang), 3],
		[
			"a hang, a lost connection and a hang",
			inTurn(hang, loseConnection, hang),
			3,
		],
		[
			"two connections lost after 15 seconds",
			answerAfter(15_000, loseConnection),
			2,
		],
		["two refusals after 15 seconds", answerAfter(15_000, refuseTooMany), 2],
		[
			"four connections lost after 10 seconds",
			answerAfter(10_000, loseConnection),
			4,
		],
		["four connections lost at once", loseConnection, 4],
		["four refusals at once", refuseTooMany, 4],
	])("gives a route up after %s", async (_, answer, tries) => {
		serve(answer);

		await expect(load()).rejects.toThrow();
		expect(liveTrainCalls()).toHaveLength(tries);
	});

	it("waits 1, 2 and 4 seconds between tries", async () => {
		const triedAt: number[] = [];
		serve((init) => {
			triedAt.push(Date.now());
			return loseConnection(init);
		});

		await expect(load()).rejects.toThrow();
		const [first] = triedAt;
		expect(triedAt.map((time) => time - first)).toEqual([0, 1000, 3000, 7000]);
	});

	it("asks for a route with new times on every try", async () => {
		serve(inTurn(hang, giveTrains));

		await load();

		const startDates = liveTrainCalls().map(([url]) =>
			new URL(String(url)).searchParams.get("startDate"),
		);
		expect(startDates).toEqual([
			"2026-12-22T08:00:00.000Z",
			"2026-12-22T08:00:15.000Z",
		]);
	});

	it.each([
		["shortly, and the page shows first", 8_000, true],
		["for long, and the request fails first", 180_000, false],
	])(
		"tries again when the phone was locked %s",
		async (_, lockedMs, showsFirst) => {
			let dropConnection = () => {};
			const waitForDrop: Answer = () =>
				new Promise((_resolve, reject) => {
					dropConnection = () => reject(new TypeError("Load failed"));
				});
			serve(inTurn(hang, waitForDrop, giveTrains));
			const request = fetchTrains("HKI", "KE");
			request.catch(() => {});
			// The second try starts after 21 seconds
			await vi.advanceTimersByTimeAsync(25_000);

			setVisibility("hidden");
			// The clock moves on while the phone sleeps, but no timer runs
			vi.setSystemTime(Date.now() + lockedMs);
			const wakeUp = [() => setVisibility("visible"), () => dropConnection()];
			for (const step of showsFirst ? wakeUp : wakeUp.reverse()) {
				step();
				await vi.advanceTimersByTimeAsync(0);
			}
			await vi.advanceTimersByTimeAsync(5_000);

			await expect(request).resolves.toMatchObject({ isFallback: false });
			expect(liveTrainCalls()).toHaveLength(3);
		},
	);

	it("tries other requests four times, however slow each try is", async () => {
		// Without a time limit of its own, a request can fail this late
		vi.stubGlobal("AbortSignal", {});
		serve(answerAfter(15_000, loseConnection));

		const request = fetchDestinations("HKI");
		const outcome = expect(request).rejects.toThrow("Failed to fetch");
		await vi.advanceTimersByTimeAsync(70_000);

		await outcome;
		expect(liveTrainCalls()).toHaveLength(4);
	});

	it("gives up a hanging destination request too", async () => {
		await expectHangToBeGivenUp(() => fetchDestinations("HKI"));
	});

	it("gives up a hanging departures request too", async () => {
		await expectHangToBeGivenUp(() => fetchDepartures("HKI"), boardRequest);
	});

	it("gives up a hanging station list request too", async () => {
		await expectHangToBeGivenUp(() => fetchStations(), {
			calls: () => callsTo("graphql"),
		});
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
			fetchDepartures("HKI"),
			fetchNotices({ stationCodes: ["HKI"], generalOnly: true }),
			// Fails, so it asks for the status too
			fetchDepartures("PSL"),
		]);
		await vi.advanceTimersByTimeAsync(60_000);

		expect((await requests).map(({ status }) => status)).toEqual([
			...Array(5).fill("fulfilled"),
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

	it("uses the same address for 15 seconds, so that people can share an answer", async () => {
		const askForTimes = async () => {
			await fetchTrains("HKI", "KE", { skipFreshCopy: true });
			const [url] = liveTrainCalls().at(-1) ?? [];
			const params = new URL(String(url)).searchParams;
			return [params.get("startDate"), params.get("endDate")];
		};
		const first = ["2026-12-22T08:00:15.000Z", "2026-12-23T10:00:15.000Z"];
		const next = ["2026-12-22T08:00:30.000Z", "2026-12-23T10:00:30.000Z"];

		vi.setSystemTime(new Date("2026-12-22T10:00:15Z"));
		expect(await askForTimes()).toEqual(first);

		await vi.advanceTimersByTimeAsync(14_999);
		expect(await askForTimes()).toEqual(first);

		// Into the next 15 seconds, and past the shortest time between requests
		await vi.advanceTimersByTimeAsync(501);
		expect(await askForTimes()).toEqual(next);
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

describe("fetchStationDepartures", () => {
	let fetchStationDepartures: typeof import("./api").fetchStationDepartures;

	const load = async (stationCode = "HKI", limit?: number) => {
		const request = fetchStationDepartures(stationCode, limit);
		request.catch(() => {});
		await vi.advanceTimersByTimeAsync(60_000);
		return request;
	};

	const fail = () => Promise.reject(new TypeError("Failed to fetch"));

	const railIsDown: Answer = async () =>
		Response.json({
			systems: [
				{
					name: "rail/api/v1/live-trains",
					status: "down",
					unresolvedIssues: [{ title: "Outage" }],
				},
			],
		});

	beforeEach(async () => {
		vi.useFakeTimers();
		vi.setSystemTime(new Date("2026-12-22T10:00:00Z"));
		vi.spyOn(console, "log").mockImplementation(() => {});
		vi.spyOn(console, "error").mockImplementation(() => {});
		vi.stubGlobal("fetch", fetchMock);
		fetchMock.mockReset();
		serve(async () => Response.json(trains));
		// The caches are module state
		vi.resetModules();
		fetchStationDepartures = (await import("./api")).fetchStationDepartures;
	});

	afterEach(() => {
		vi.useRealTimers();
		vi.unstubAllGlobals();
		vi.restoreAllMocks();
	});

	it("asks for exactly 30 departing trains", async () => {
		await load();

		expect(liveTrainCalls().map(([url]) => url)).toEqual([
			"https://rata.digitraffic.fi/api/v1/live-trains/station/HKI?arrived_trains=0&arriving_trains=0&departed_trains=0&departing_trains=30&include_nonstopping=false&train_categories=Commuter",
		]);
	});

	it("asks for as many trains as told", async () => {
		await load("HKI", 60);

		expect(liveTrainCalls()[0][0]).toContain("departing_trains=60&");
	});

	it("returns the departures with the time of the answer", async () => {
		const askedAt = Date.now();

		const result = await load();

		expect(result.trains).toMatchObject([
			{ trainNumber: 1, originDepartureTime: "2026-12-22T10:30:00.000Z" },
		]);
		expect(result.isFallback).toBe(false);
		expect(result.fetchedAt).toBe(askedAt);
	});

	it("gives the saved departures, however old, and how many were asked for", async () => {
		const { getSavedDepartures } = await import("./api");
		expect(getSavedDepartures("HKI")).toBeNull();
		const { fetchedAt } = await load("HKI", 60);
		await vi.advanceTimersByTimeAsync(60 * 60_000);

		expect(getSavedDepartures("HKI")).toMatchObject({
			trains: [{ trainNumber: 1 }],
			fetchedAt,
			isFull: false,
			limit: 60,
		});
		expect(getSavedDepartures("KE")).toBeNull();
	});

	it("asks the server every time", async () => {
		await load();
		await load();

		expect(liveTrainCalls()).toHaveLength(2);
	});

	it("says that the answer is full when it holds as many trains as asked for", async () => {
		await expect(load("HKI", 1)).resolves.toMatchObject({ isFull: true });
		await expect(load("HKI", 2)).resolves.toMatchObject({ isFull: false });
	});

	it("remembers whether the last good answer was full", async () => {
		await load("HKI", 1);
		serve(fail);

		// One train is not a full answer to a request for 60
		await expect(load("HKI", 60)).resolves.toMatchObject({
			isFallback: true,
			isFull: true,
		});
	});

	it("returns an empty list for a station with no trains", async () => {
		serve(async () => Response.json({ code: "TRAIN_NOT_FOUND" }));

		await expect(load()).resolves.toMatchObject({ trains: [] });
	});

	it("falls back to the last good answer", async () => {
		const first = await load();
		serve(fail, railIsDown);

		const second = await load("HKI", 60);

		expect(second).toEqual({ ...first, isFallback: true, limit: 30 });
	});

	it("falls back after an error response", async () => {
		await load();
		serve(async () => new Response("broken", { status: 500 }));

		await expect(load()).resolves.toMatchObject({ isFallback: true });
	});

	it("keeps the copy of the request that started last", async () => {
		serveByUrl(
			{
				// The first request answers last
				"departing_trains=30": () =>
					new Promise((resolve) => {
						setTimeout(() => resolve(Response.json(trains)), 5_000);
					}),
			},
			async () => Response.json([{ ...trains[0], trainNumber: 2 }]),
		);
		const older = fetchStationDepartures("HKI", 30);
		const newer = fetchStationDepartures("HKI", 60);
		await vi.advanceTimersByTimeAsync(10_000);
		const [first, second] = await Promise.all([older, newer]);
		expect(first.fetchedAt).toBeGreaterThan(second.fetchedAt);
		serve(fail);

		const saved = await load();

		expect(saved).toEqual({ ...second, isFallback: true, limit: 60 });
	});

	it("keeps the answers of different stations apart", async () => {
		await load("HKI");
		serve(fail);

		await expect(load("PSL")).rejects.toThrow("Failed to fetch");
	});

	it("says so when Digitraffic is down and there is no copy", async () => {
		serve(fail, railIsDown);

		await expect(load()).rejects.toMatchObject({
			serviceStatus: { isDown: true },
		});
	});
});
