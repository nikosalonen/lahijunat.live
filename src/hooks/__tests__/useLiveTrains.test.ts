import { act, renderHook } from "@testing-library/preact";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Train } from "../../types";
import type { TrainsResult } from "../../utils/api";
import { useLiveTrains } from "../useLiveTrains";

type Load = () => Promise<TrainsResult>;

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

	it("shows an error until a good answer comes", async () => {
		const load = vi.fn<Load>().mockRejectedValue(new Error("Failed to fetch"));
		const { result, refresh } = await setup(load);

		expect(result.current.status).toBe("error");
		expect(result.current.error?.type).toBe("network");

		load.mockImplementation(async () => answer());
		await refresh();
		expect(result.current.status).toBe("ready");
		expect(result.current.error).toBeNull();
	});

	it("treats a timeout as a network error", async () => {
		const load = vi
			.fn<Load>()
			.mockRejectedValue(new DOMException("signal timed out", "TimeoutError"));
		const { result } = await setup(load);

		expect(result.current.error?.type).toBe("network");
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

	it("skips a refresh while the same load is running", async () => {
		const request = openRequest();
		const { refresh } = await setup(request.load);

		await refresh();

		expect(request.load).toHaveBeenCalledTimes(1);
	});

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
