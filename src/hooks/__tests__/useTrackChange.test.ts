import { act, renderHook } from "@testing-library/preact";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { showToast } from "@/utils/toast";
import { useTrackChange } from "../useTrackChange";

vi.mock("@/utils/toast", () => ({
	showToast: vi.fn(),
	TOAST_EVENT: "show-toast",
}));

const KEY = "123-HKI-2024-03-20T10:00:00.000Z";
const MINUTE = 60 * 1000;

type Args = Parameters<typeof useTrackChange>[0];

const renderTrack = (props: Partial<Args> = {}) => {
	const initialProps: Args = {
		journeyKey: KEY,
		track: "1",
		line: "A",
		isFavorite: false,
		...props,
	};
	const hook = renderHook((args: Args) => useTrackChange(args), {
		initialProps,
	});
	return {
		...hook,
		update: (changes: Partial<Args> = {}) => {
			Object.assign(initialProps, changes);
			hook.rerender({ ...initialProps });
		},
	};
};

const storedEntry = (key = KEY) =>
	JSON.parse(localStorage.getItem("trackMemory") ?? "{}")[key];

const storeEntries = (entries: Record<string, unknown>) =>
	localStorage.setItem("trackMemory", JSON.stringify(entries));

const passTime = (ms: number) =>
	act(() => {
		vi.advanceTimersByTime(ms);
	});

describe("useTrackChange", () => {
	beforeEach(() => {
		localStorage.clear();
		vi.clearAllMocks();
		vi.useFakeTimers();
		vi.setSystemTime(new Date("2024-03-20T09:00:00.000Z"));
	});

	afterEach(() => {
		vi.restoreAllMocks();
		vi.useRealTimers();
	});

	it("keeps previousTrack after a re-render", () => {
		const { result, update } = renderTrack();
		expect(result.current.previousTrack).toBeNull();

		update({ track: "4" });
		update();
		update();

		expect(result.current.previousTrack).toBe("1");
	});

	it('1 → 4 → 2 gives "1"', () => {
		const { result, update } = renderTrack();

		update({ track: "4" });
		update({ track: "2" });

		expect(result.current.previousTrack).toBe("1");
	});

	it("1 → 4 → 1 gives null", () => {
		const { result, update } = renderTrack();

		update({ track: "4" });
		update({ track: "1" });

		expect(result.current.previousTrack).toBeNull();
	});

	it("reads a change back after a remount", () => {
		const first = renderTrack();
		first.update({ track: "4" });
		first.unmount();

		const { result } = renderTrack({ track: "4" });

		expect(result.current.previousTrack).toBe("1");
	});

	it("keeps the change for a train watched for 90 minutes", () => {
		const first = renderTrack();
		first.update({ track: "4" });
		for (let minute = 0; minute < 90; minute++) {
			passTime(MINUTE);
			first.update();
		}
		first.unmount();

		const { result } = renderTrack({ track: "4" });

		expect(result.current.previousTrack).toBe("1");
	});

	it("accepts an old entry without originalTrack", () => {
		storeEntries({ [KEY]: { track: "1", timestamp: Date.now() } });

		const { result } = renderTrack({ track: "4" });

		expect(result.current.previousTrack).toBe("1");
		expect(storedEntry()).toEqual({
			track: "4",
			originalTrack: "1",
			timestamp: Date.now(),
		});
	});

	it("ignores a stored entry older than 1 hour", () => {
		storeEntries({
			[KEY]: { track: "1", timestamp: Date.now() - 61 * MINUTE },
		});

		const { result } = renderTrack({ track: "4" });

		expect(result.current.previousTrack).toBeNull();
	});

	it("puts originalTrack back when the stored entry was removed", () => {
		const { update } = renderTrack();
		update({ track: "4" });
		localStorage.clear();

		passTime(11 * MINUTE);
		update();

		expect(storedEntry()).toMatchObject({ track: "4", originalTrack: "1" });
	});

	it("leaves localStorage alone while the track stays the same", () => {
		const { update } = renderTrack();
		const read = vi.spyOn(localStorage, "getItem");
		const write = vi.spyOn(localStorage, "setItem");

		passTime(10 * MINUTE);
		update();

		expect(read).not.toHaveBeenCalled();
		expect(write).not.toHaveBeenCalled();
	});

	it("keeps at most 1000 entries", () => {
		storeEntries(
			Object.fromEntries(
				Array.from({ length: 1000 }, (_, i) => [
					`train-${i}`,
					{ track: "1", timestamp: Date.now() - MINUTE + i },
				]),
			),
		);

		renderTrack();

		const memory = JSON.parse(localStorage.getItem("trackMemory") ?? "{}");
		expect(Object.keys(memory)).toHaveLength(1000);
		expect(memory["train-0"]).toBeUndefined();
		expect(memory[KEY]).toBeDefined();
	});

	it.each([undefined, ""])("ignores the track %j", (track) => {
		const { result, update } = renderTrack();
		update({ track: "4" });
		const before = storedEntry();

		update({ track });

		expect(result.current.previousTrack).toBeNull();
		expect(storedEntry()).toEqual(before);
	});

	it("starts over for another journey", () => {
		const { result, update } = renderTrack();
		update({ track: "4" });

		update({ journeyKey: "456-HKI-2024-03-20T11:00:00.000Z", track: "7" });

		expect(result.current.previousTrack).toBeNull();
		expect(storedEntry("456-HKI-2024-03-20T11:00:00.000Z")).toMatchObject({
			track: "7",
			originalTrack: "7",
		});
	});

	it("toasts once per change on a favorite", () => {
		const { update } = renderTrack({ isFavorite: true });
		expect(showToast).not.toHaveBeenCalled();

		for (const track of ["4", "2", "1"]) {
			update({ track });
			update();
		}

		expect(vi.mocked(showToast).mock.calls).toEqual(
			["4", "2", "1"].map((track) => [
				`Raide muuttunut: A → Raide ${track}`,
				"warning",
				6000,
			]),
		);
	});

	it("no toast for other trains", () => {
		const { update } = renderTrack();

		update({ track: "4" });

		expect(showToast).not.toHaveBeenCalled();
	});

	it("toasts a change found on load once the favorite status arrives", () => {
		storeEntries({ [KEY]: { track: "1", timestamp: Date.now() } });
		const { update } = renderTrack({ track: "4" });

		update({ isFavorite: true });

		expect(showToast).toHaveBeenCalledTimes(1);
	});

	it("no toast after a reload for a change stored before", () => {
		storeEntries({
			[KEY]: { track: "4", originalTrack: "1", timestamp: Date.now() },
		});

		renderTrack({ track: "4", isFavorite: true });

		expect(showToast).not.toHaveBeenCalled();
	});

	it("leaves the warning to the route board when the station board sees the change first", () => {
		const route = renderTrack({ isFavorite: true });
		route.unmount();

		const station = renderTrack({ track: "2", isFavorite: undefined });
		expect(station.result.current.previousTrack).toBe("1");
		station.unmount();
		expect(showToast).not.toHaveBeenCalled();

		renderTrack({ track: "2", isFavorite: true });
		expect(showToast).toHaveBeenCalledTimes(1);
	});

	it("does not take an older copy of the train for a change", () => {
		const newer = renderTrack({ track: "2", version: 20, isFavorite: true });
		newer.unmount();

		// A route shows its saved trains until the new ones arrive
		const { update } = renderTrack({
			track: "1",
			version: 10,
			isFavorite: true,
		});
		update({ track: "2", version: 21 });

		expect(showToast).not.toHaveBeenCalled();
	});

	it("no toast for an old change when a train is hearted later", () => {
		const { update } = renderTrack();
		update({ track: "4" });

		passTime(2000);
		update({ isFavorite: true });

		expect(showToast).not.toHaveBeenCalled();
	});
});
