import { act, renderHook } from "@testing-library/preact";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Train } from "../../types";
import type { TrainsResult } from "../../utils/api";
import { TOAST_EVENT, type ToastEvent } from "../../utils/toast";
import { useLiveTrains } from "../useLiveTrains";

type Load = Parameters<typeof useLiveTrains>[0]["load"];

const train = (trainNumber: string) => ({ trainNumber }) as Train;

const answer = (
	trainNumber = "1",
	{ age = 0, isFallback = false } = {},
): TrainsResult => ({
	trains: [train(trainNumber)],
	fetchedAt: Date.now() - age,
	isFallback,
});

const numbers = (trains: Train[]) => trains.map((t) => t.trainNumber);

// A request that stays open until the test settles it
const openRequest = () => {
	let resolve!: (result: TrainsResult) => void;
	let reject!: (error: Error) => void;
	const promise = new Promise<TrainsResult>((res, rej) => {
		resolve = res;
		reject = rej;
	});
	return { load: vi.fn<Load>(() => promise), resolve, reject };
};

const advance = (ms: number) =>
	act(async () => {
		await vi.advanceTimersByTimeAsync(ms);
	});

const setVisibility = async (visibility: "visible" | "hidden") => {
	await act(async () => {
		Object.defineProperty(document, "visibilityState", {
			configurable: true,
			get: () => visibility,
		});
		document.dispatchEvent(new Event("visibilitychange"));
	});
	await advance(0);
};

const getInterval = () => 30_000;

const setup = async (load: Load) => {
	const hook = renderHook(
		(props: { load: Load; refreshSignal: number }) =>
			useLiveTrains({ ...props, getInterval }),
		{ initialProps: { load, refreshSignal: 0 } },
	);
	await advance(0);
	const rerender = async (nextLoad: Load, refreshSignal = 0) => {
		hook.rerender({ load: nextLoad, refreshSignal });
		await advance(0);
	};
	const refresh = async () => {
		await act(async () => {
			hook.result.current.refresh();
		});
	};
	return { result: hook.result, rerender, refresh };
};

describe("useLiveTrains", () => {
	beforeEach(() => {
		vi.useFakeTimers();
		vi.setSystemTime(new Date("2026-12-22T10:00:00Z"));
		vi.spyOn(console, "log").mockImplementation(() => {});
		vi.spyOn(console, "error").mockImplementation(() => {});
		vi.spyOn(console, "debug").mockImplementation(() => {});
	});

	afterEach(async () => {
		await setVisibility("visible");
		vi.useRealTimers();
		vi.restoreAllMocks();
	});

	it("is loading until the first answer", async () => {
		const request = openRequest();
		const { result } = await setup(request.load);

		expect(result.current.status).toBe("loading");

		await act(async () => request.resolve(answer("1")));
		expect(result.current.status).toBe("ready");
		expect(numbers(result.current.trains)).toEqual(["1"]);
		expect(result.current.fetchedAt).toBe(Date.now());
	});

	describe("with a saved copy", () => {
		const setupSaved = async (load: Load, age: number) => {
			const saved = answer("saved", { age });
			const hook = renderHook(() =>
				useLiveTrains({
					load,
					getInterval,
					refreshSignal: 0,
					getSaved: () => saved,
				}),
			);
			await advance(0);
			return { result: hook.result, saved };
		};

		it("shows it while the first load runs", async () => {
			const request = openRequest();
			const { result, saved } = await setupSaved(request.load, 60_000);

			expect(result.current.status).toBe("ready");
			expect(numbers(result.current.trains)).toEqual(["saved"]);
			expect(result.current.fetchedAt).toBe(saved.fetchedAt);
			expect(result.current.isOld).toBe(false);
			expect(result.current.isRecent).toBe(true);

			request.resolve(answer("new"));
			await advance(0);
			expect(numbers(result.current.trains)).toEqual(["new"]);
		});

		it("an old one is not recent, and says so when the load is slow", async () => {
			const { result } = await setupSaved(openRequest().load, 10 * 60_000);
			expect(result.current.isRecent).toBe(false);
			expect(result.current.isOld).toBe(false);

			await advance(7000);
			expect(result.current.isOld).toBe(true);
		});

		it("stays on screen when the load fails", async () => {
			const load = vi.fn<Load>().mockRejectedValue(new Error("offline"));
			const { result } = await setupSaved(load, 10 * 60_000);

			expect(result.current.status).toBe("ready");
			expect(numbers(result.current.trains)).toEqual(["saved"]);
			expect(result.current.isOld).toBe(true);
		});
	});

	it("shows an error until a good answer comes", async () => {
		const load = vi
			.fn<Load>()
			.mockRejectedValue(new TypeError("Failed to fetch"));
		const { result, refresh } = await setup(load);

		expect(result.current.status).toBe("error");
		expect(result.current.error).toEqual({ type: "network" });

		load.mockImplementation(async () => answer());
		await refresh();
		expect(result.current.status).toBe("ready");
		expect(result.current.error).toBeNull();
	});

	// Without a message the reader gets the translated text of the type
	it.each([
		["no signal, in Safari", new TypeError("Load failed"), "network"],
		["no signal, in Chrome", new TypeError("Failed to fetch"), "network"],
		[
			"a timeout",
			new DOMException("signal timed out", "TimeoutError"),
			"network",
		],
		[
			"an ended request",
			new DOMException("The operation was aborted", "AbortError"),
			"network",
		],
		[
			"HTTP 500",
			new Error("Failed to fetch trains: 500 Internal Server Error"),
			"api",
		],
		[
			"HTTP 429",
			Object.assign(new Error("Try again later"), { status: 429 }),
			"rateLimit",
		],
	])(
		"tells the type of an error without its text: %s",
		async (_, error, type) => {
			const { result } = await setup(vi.fn<Load>().mockRejectedValue(error));

			expect(result.current.error).toEqual({ type });
		},
	);

	it("passes on what Digitraffic says about its own disruption", async () => {
		const serviceStatus = {
			isDown: true,
			affectedSystems: [],
			issues: [{ title: "Junatiedoissa häiriö", createdAt: "", severity: "" }],
			statusPageUrl: "",
		};
		const { result } = await setup(
			vi
				.fn<Load>()
				.mockRejectedValue(
					Object.assign(new TypeError("Load failed"), { serviceStatus }),
				),
		);

		expect(result.current.error).toEqual({
			type: "serviceDown",
			message: "Junatiedoissa häiriö",
			serviceStatus,
		});
	});

	it("not old when the copy is 3 minutes old but the refresh worked", async () => {
		const { result } = await setup(async () => answer("1", { age: 180_000 }));

		expect(result.current.isOld).toBe(false);
	});

	it("old when the refresh failed and the data is 2 min 1 s old", async () => {
		const load = vi
			.fn<Load>()
			.mockResolvedValueOnce(answer())
			.mockRejectedValue(new Error("Failed to fetch"));
		const { result } = await setup(load);

		await advance(120_000);
		expect(result.current.isOld).toBe(false);

		await advance(1000);
		expect(result.current.isOld).toBe(true);
	});

	it("old when the answer is a fallback copy over 2 minutes old", async () => {
		const { result } = await setup(async () =>
			answer("1", { age: 121_000, isFallback: true }),
		);

		expect(result.current.isOld).toBe(true);
	});

	it("old when the refresh hangs for more than 5 seconds", async () => {
		const load = vi
			.fn<Load>()
			.mockResolvedValueOnce(answer("1", { age: 121_000 }))
			.mockReturnValue(new Promise(() => {}));
		const { result, refresh } = await setup(load);

		await refresh();
		await advance(5000);
		expect(result.current.isOld).toBe(false);

		await advance(1000);
		expect(result.current.isOld).toBe(true);
	});

	it("not old again after a good refresh", async () => {
		const load = vi
			.fn<Load>()
			.mockResolvedValueOnce(answer("1", { age: 121_000 }))
			.mockRejectedValueOnce(new Error("Failed to fetch"))
			.mockImplementation(async () => answer());
		const { result, refresh } = await setup(load);

		await refresh();
		expect(result.current.isOld).toBe(true);

		await refresh();
		expect(result.current.isOld).toBe(false);
	});

	it("stays failed when the app reuses its own copy", async () => {
		const copy = answer();
		const load = vi
			.fn<Load>()
			.mockResolvedValueOnce(copy)
			.mockRejectedValueOnce(new Error("Failed to fetch"))
			.mockResolvedValue(copy);
		const { result, refresh } = await setup(load);
		await refresh();
		await refresh();

		await advance(120_000);
		expect(result.current.isOld).toBe(false);
		load.mockClear();
		await advance(1000);
		expect(result.current.isOld).toBe(true);
		expect(load).not.toHaveBeenCalled();
	});

	it("keeps the trains when a later refresh throws", async () => {
		const load = vi
			.fn<Load>()
			.mockResolvedValueOnce(answer("1"))
			.mockRejectedValue(new Error("Failed to fetch"));
		const { result, refresh } = await setup(load);

		await refresh();

		expect(load).toHaveBeenCalledTimes(2);
		expect(numbers(result.current.trains)).toEqual(["1"]);
		expect(result.current.status).toBe("ready");
		expect(result.current.error).toBeNull();
	});

	it("keeps knowing that there are more trains when a refresh fails", async () => {
		const load = vi
			.fn<Load>()
			.mockResolvedValueOnce({ ...answer("1"), isFull: true })
			.mockResolvedValueOnce({
				...answer("1", { isFallback: true }),
				isFull: true,
			})
			.mockRejectedValue(new Error("Failed to fetch"));
		const { result, refresh } = await setup(load);
		expect(result.current.isFull).toBe(true);

		// A saved copy
		await refresh();
		expect(result.current.isFull).toBe(true);

		// No answer at all
		await refresh();
		expect(load).toHaveBeenCalledTimes(3);
		expect(result.current.isFull).toBe(true);
	});

	it("skips a refresh while the same load is running", async () => {
		const request = openRequest();
		const { refresh } = await setup(request.load);

		await refresh();

		expect(request.load).toHaveBeenCalledTimes(1);
	});

	it("can refresh again when handling a failure throws", async () => {
		const load = vi.fn<Load>().mockResolvedValue(answer());
		const { result, refresh } = await setup(load);
		load.mockRejectedValueOnce(new Error("Failed to fetch"));
		vi.mocked(console.error).mockImplementationOnce(() => {
			throw new Error("logging failed");
		});
		await act(async () => {
			await expect(result.current.refresh()).rejects.toThrow("logging failed");
		});
		load.mockClear();

		await refresh();

		expect(load).toHaveBeenCalledTimes(1);
	});

	it("does not start a second request when the page returns during one", async () => {
		const request = openRequest();
		await setup(request.load);

		await setVisibility("hidden");
		await setVisibility("visible");
		expect(request.load).toHaveBeenCalledTimes(1);

		await act(async () => request.resolve(answer()));
		request.load.mockClear();
		await advance(60_000);
		expect(request.load).toHaveBeenCalled();
	});

	it.each(["resolve", "reject"] as const)(
		"ignores a request that settles by %s after unmounting",
		async (outcome) => {
			const request = openRequest();
			const interval = vi.fn(() => 30_000);
			const hook = renderHook(() =>
				useLiveTrains({
					load: request.load,
					getInterval: interval,
					refreshSignal: 0,
				}),
			);
			await advance(0);
			hook.unmount();
			// Preact runs effect cleanups after the unmount, not during it
			await advance(100);

			await act(async () => {
				if (outcome === "resolve") request.resolve(answer());
				else request.reject(new Error("Failed to fetch"));
			});
			await advance(60_000);

			expect(interval).not.toHaveBeenCalled();
			expect(console.error).not.toHaveBeenCalled();
			expect(request.load).toHaveBeenCalledTimes(1);
		},
	);

	it("stops polling while the page is hidden and loads on return", async () => {
		const load = vi.fn<Load>(async () => answer());
		await setup(load);
		await setVisibility("hidden");
		load.mockClear();

		await advance(300_000);
		expect(load).not.toHaveBeenCalled();

		await setVisibility("visible");
		expect(load).toHaveBeenCalledTimes(1);
	});

	it("a new refreshSignal loads at once", async () => {
		const load = vi.fn<Load>(async () => answer());
		const { rerender } = await setup(load);
		load.mockClear();

		await rerender(load, 1);

		expect(load).toHaveBeenCalledTimes(1);
	});

	describe("when a refresh fails", () => {
		const onToast = vi.fn();
		const handleToast = (event: Event) =>
			onToast((event as CustomEvent<ToastEvent>).detail);

		beforeEach(() => {
			onToast.mockClear();
			window.addEventListener(TOAST_EVENT, handleToast);
		});
		afterEach(() => {
			window.removeEventListener(TOAST_EVENT, handleToast);
		});

		const failed = {
			message: "Päivitys ei onnistunut. Yritä hetken päästä uudelleen.",
			type: "warning",
		};

		it("tells the reader who asked for it", async () => {
			const load = vi.fn<Load>().mockResolvedValueOnce(answer());
			load.mockRejectedValue(new Error("500"));
			const { refresh } = await setup(load);
			expect(onToast).not.toHaveBeenCalled();

			await refresh();

			expect(onToast).toHaveBeenCalledTimes(1);
			expect(onToast).toHaveBeenCalledWith(expect.objectContaining(failed));
		});

		it("tells the reader also when only the saved copy came", async () => {
			const load = vi.fn<Load>().mockResolvedValueOnce(answer());
			load.mockImplementation(async () =>
				answer("1", { age: 60_000, isFallback: true }),
			);
			const { refresh } = await setup(load);

			await refresh();

			expect(onToast).toHaveBeenCalledWith(expect.objectContaining(failed));
		});

		it("stays quiet when nobody asked", async () => {
			const load = vi.fn<Load>().mockResolvedValueOnce(answer());
			load.mockRejectedValue(new Error("500"));
			await setup(load);

			await advance(65_000);

			expect(load.mock.calls.length).toBeGreaterThan(1);
			expect(onToast).not.toHaveBeenCalled();
		});
	});

	describe("a manual refresh while another load is running", () => {
		/** Starts a refresh while the first load is open, then settles that load. */
		const refreshDuring = async (
			settle: (request: ReturnType<typeof openRequest>) => void,
		) => {
			const first = openRequest();
			const load = vi.fn<Load>(async () => answer("2"));
			load.mockImplementationOnce(first.load);
			const { result, refresh } = await setup(load);
			await refresh();
			await refresh();
			expect(load).toHaveBeenCalledTimes(1);

			await act(async () => settle(first));
			await advance(0);
			return { load, result };
		};

		it.each<[string, Parameters<typeof refreshDuring>[0]]>([
			["fails", ({ reject }) => reject(new Error("Failed to fetch"))],
			[
				"falls back to a saved copy",
				({ resolve }) => resolve(answer("1", { isFallback: true })),
			],
			[
				"reuses a saved copy",
				({ resolve }) => resolve(answer("1", { age: 60_000 })),
			],
		])("runs once after that load %s", async (_name, settle) => {
			const { load, result } = await refreshDuring(settle);

			expect(load).toHaveBeenCalledTimes(2);
			expect(load).toHaveBeenLastCalledWith({ isManual: true });
			expect(numbers(result.current.trains)).toEqual(["2"]);
		});

		it("is not needed when that load brings new data", async () => {
			const { load } = await refreshDuring(({ resolve }) =>
				resolve(answer("1")),
			);

			expect(load).toHaveBeenCalledTimes(1);
		});
	});

	it("the first load, polling and the return of the page are not manual", async () => {
		const load = vi.fn<Load>(async () => answer());
		await setup(load);
		await advance(60_000);
		await setVisibility("hidden");
		await setVisibility("visible");

		expect(load.mock.calls.length).toBeGreaterThanOrEqual(3);
		for (const [options] of load.mock.calls) {
			expect(options).toEqual({ isManual: false });
		}
	});

	it("a new refreshSignal and a call to refresh are manual", async () => {
		const load = vi.fn<Load>(async () => answer());
		const { rerender, refresh } = await setup(load);
		load.mockClear();

		await rerender(load, 1);
		expect(load.mock.calls).toEqual([[{ isManual: true }]]);

		await refresh();
		expect(load.mock.calls).toEqual([
			[{ isManual: true }],
			[{ isManual: true }],
		]);
	});

	it("a slow answer for the previous load function is ignored", async () => {
		const slow = openRequest();
		const { result, rerender } = await setup(slow.load);
		await rerender(async () => answer("2"));

		await act(async () => slow.resolve(answer("1")));

		expect(numbers(result.current.trains)).toEqual(["2"]);
	});

	it("a late failure of the previous load function is ignored", async () => {
		const slow = openRequest();
		const { result, rerender } = await setup(slow.load);
		await rerender(async () => answer("2", { age: 121_000 }));

		await act(async () => slow.reject(new Error("Failed to fetch")));

		expect(result.current.status).toBe("ready");
		expect(result.current.isOld).toBe(false);
	});

	it("a new load function loads at once, also while another load is running, and keeps the old trains meanwhile", async () => {
		const first = vi
			.fn<Load>()
			.mockResolvedValueOnce(answer("1"))
			.mockReturnValue(new Promise(() => {}));
		const { result, rerender, refresh } = await setup(first);
		await refresh();
		const second = openRequest();

		await rerender(second.load);

		expect(second.load).toHaveBeenCalledTimes(1);
		expect(numbers(result.current.trains)).toEqual(["1"]);
		expect(result.current.status).toBe("ready");

		await act(async () => second.resolve(answer("2")));
		expect(numbers(result.current.trains)).toEqual(["2"]);
	});
});
