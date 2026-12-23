import { act, renderHook, waitFor } from "@testing-library/preact";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
	buildAlertTarget,
	onFavoriteAdded,
	unsubscribeTrainAlerts,
} from "@/utils/pushAlerts";
import { removeFavorite, setFavorite } from "@/utils/storage";
import { showToast } from "@/utils/toast";
import type { Train } from "../../types";
import { useTrainFavorite } from "../useTrainFavorite";

// Like the real storage: reads are empty until it has loaded, and changes wait
// for that too
const storage = vi.hoisted(() => ({
	favorites: {} as Record<string, object>,
	loaded: Promise.resolve(),
}));

vi.mock("@/utils/storage", () => ({
	initStorage: vi.fn(() => storage.loaded),
	getFavoritesSync: vi.fn(() => storage.favorites),
	setFavorite: vi.fn(async (trainNumber: string, data: object) => {
		await storage.loaded;
		storage.favorites[trainNumber] = data;
	}),
	removeFavorite: vi.fn(async (trainNumber: string) => {
		await storage.loaded;
		delete storage.favorites[trainNumber];
	}),
	updateFavorite: vi.fn(async (trainNumber: string, changes: object) => {
		await storage.loaded;
		Object.assign(storage.favorites[trainNumber] ?? {}, changes);
	}),
}));

vi.mock("@/utils/toast", () => ({ showToast: vi.fn() }));

vi.mock("@/utils/translations", () => ({ t: (key: string) => key }));

const mockAlertTarget = vi.hoisted(() => ({
	trainNumber: 123,
	departureDate: "2024-03-20",
	from: "HKI",
	to: "TPE",
	fromName: "Helsinki",
	toName: "Tampere",
	title: "A 12:00 Helsinki → Tampere",
	lang: "fi",
	cancelled: false,
}));

vi.mock("@/utils/pushAlerts", () => ({
	buildAlertTarget: vi.fn(() => mockAlertTarget),
	onFavoriteAdded: vi.fn(() => Promise.resolve()),
	unsubscribeTrainAlerts: vi.fn(() => Promise.resolve()),
}));

const train = {
	trainNumber: "123",
	commuterLineID: "A",
	timeTableRows: [
		{
			stationShortCode: "HKI",
			type: "DEPARTURE",
			scheduledTime: "2024-03-20T10:00:00.000Z",
			liveEstimateTime: "2024-03-20T10:00:00.000Z",
			commercialTrack: "1",
		},
	],
} as Train;

const removeAfter = "2024-03-20T10:10:00.000Z";

const savedFavorite = {
	highlighted: true,
	removeAfter,
	journeyKey: "123-HKI-TPE",
	track: "1",
	alertTarget: mockAlertTarget,
};

const beforeDeparture = new Date("2024-03-20T09:55:00.000Z");
const afterExpiry = new Date("2024-03-20T10:11:00.000Z");

const renderFavorite = (
	initialProps: Partial<Parameters<typeof useTrainFavorite>[0]> = {},
) =>
	renderHook(
		(props: Partial<Parameters<typeof useTrainFavorite>[0]>) =>
			useTrainFavorite({
				train,
				stationCode: "HKI",
				destinationCode: "TPE",
				now: beforeDeparture,
				...props,
			}),
		{ initialProps },
	);

/** Makes the storage load slowly. Call the result to finish loading. */
const loadSlowly = (saved: Record<string, object> = {}) => {
	let finish = () => {};
	storage.loaded = new Promise((resolve) => {
		finish = resolve;
	});
	return () =>
		act(async () => {
			Object.assign(storage.favorites, saved);
			finish();
		});
};

const toggle = async (toggleFavorite: () => void) => {
	await act(async () => {
		toggleFavorite();
	});
};

describe("useTrainFavorite", () => {
	beforeEach(() => {
		vi.clearAllMocks();
		storage.favorites = {};
		storage.loaded = Promise.resolve();
	});

	afterEach(() => {
		vi.restoreAllMocks();
	});

	describe("while the storage loads", () => {
		it("marks a saved favorite as soon as loading ends", async () => {
			const finishLoading = loadSlowly({ "123": { ...savedFavorite } });
			const { result } = renderFavorite();
			expect(result.current.isFavorite).toBe(false);

			await finishLoading();

			expect(result.current.isFavorite).toBe(true);
		});

		it("does not bring an expired favorite back", async () => {
			const finishLoading = loadSlowly({ "123": { ...savedFavorite } });
			const { result } = renderFavorite({ now: afterExpiry });

			await finishLoading();

			expect(result.current.isFavorite).toBe(false);
			expect(storage.favorites).toEqual({});
		});

		it("a tap made while the storage loads wins", async () => {
			const finishLoading = loadSlowly();
			const { result } = renderFavorite();

			act(() => result.current.toggleFavorite());
			expect(result.current.isFavorite).toBe(true);
			await finishLoading();
			expect(result.current.isFavorite).toBe(true);

			// Also when the last tap removes what was saved before
			const finishAgain = loadSlowly({ "456": { ...savedFavorite } });
			const other = renderFavorite({ train: { ...train, trainNumber: "456" } });
			act(() => other.result.current.toggleFavorite());
			act(() => other.result.current.toggleFavorite());
			await finishAgain();
			expect(other.result.current.isFavorite).toBe(false);
			expect(storage.favorites).not.toHaveProperty("456");
		});

		it("keeps showing a tapped favorite when new train data comes before loading ends", async () => {
			const finishLoading = loadSlowly();
			const { result, rerender } = renderFavorite();
			act(() => result.current.toggleFavorite());

			rerender({ now: new Date("2024-03-20T09:56:00.000Z") });
			expect(result.current.isFavorite).toBe(true);
			await finishLoading();

			expect(storage.favorites).toHaveProperty("123");
			expect(result.current.isFavorite).toBe(true);
		});

		it("looks up the current train when the train changed meanwhile", async () => {
			const finishLoading = loadSlowly({ "123": { ...savedFavorite } });
			const { result, rerender } = renderFavorite();

			rerender({ train: { ...train, trainNumber: "456" } });
			await finishLoading();

			expect(result.current.isFavorite).toBe(false);
		});

		it("a tap on one train does not mark the next one", async () => {
			const finishLoading = loadSlowly();
			const { result, rerender } = renderFavorite();
			act(() => result.current.toggleFavorite());

			rerender({ train: { ...train, trainNumber: "456" } });
			expect(result.current.isFavorite).toBe(false);
			await finishLoading();

			expect(result.current.isFavorite).toBe(false);
			expect(Object.keys(storage.favorites)).toEqual(["123"]);
		});

		it("a favorite tapped while loading still expires", async () => {
			const finishLoading = loadSlowly();
			const { result, rerender } = renderFavorite();
			act(() => result.current.toggleFavorite());
			await finishLoading();

			rerender({ now: afterExpiry });
			await act(async () => {});

			expect(result.current.isFavorite).toBe(false);
			expect(storage.favorites).toEqual({});
		});

		it("a favorite tapped while loading can be removed elsewhere later", async () => {
			const finishLoading = loadSlowly();
			const { result, rerender } = renderFavorite();
			act(() => result.current.toggleFavorite());
			await finishLoading();
			await waitFor(() => expect(onFavoriteAdded).toHaveBeenCalled());
			await act(async () => {});
			expect(result.current.isFavorite).toBe(true);

			storage.favorites = {};
			rerender({ now: new Date("2024-03-20T09:56:00.000Z") });

			expect(result.current.isFavorite).toBe(false);
		});

		it("does nothing when the row is gone before loading ends", async () => {
			const finishLoading = loadSlowly({ "123": { ...savedFavorite } });
			const { unmount } = renderFavorite({ now: afterExpiry });

			unmount();
			await finishLoading();

			expect(removeFavorite).not.toHaveBeenCalled();
		});
	});

	it("drops an expired favorite that was already loaded, and it stays gone", async () => {
		storage.favorites = { "123": { ...savedFavorite } };
		const { result } = renderFavorite({ now: afterExpiry });

		await act(async () => {});

		expect(result.current.isFavorite).toBe(false);
		expect(storage.favorites).toEqual({});
	});

	describe("a late train", () => {
		/** The train above, with changes to its departure. */
		const late = (changes: Partial<Train["timeTableRows"][0]>) => ({
			...train,
			timeTableRows: [{ ...train.timeTableRows[0], ...changes }],
		});

		it("keeps its favorite when the old expiry has passed", async () => {
			storage.favorites = { "123": { ...savedFavorite } };
			const { result } = renderFavorite({
				train: late({ liveEstimateTime: "2024-03-20T10:30:00.000Z" }),
				now: afterExpiry,
			});
			await act(async () => {});

			expect(result.current.isFavorite).toBe(true);
			expect(storage.favorites["123"]).toMatchObject({
				removeAfter: "2024-03-20T10:40:00.000Z",
			});
		});

		it("keeps its favorite while the delay is unknown", async () => {
			storage.favorites = { "123": { ...savedFavorite } };
			const { result } = renderFavorite({
				train: late({ liveEstimateTime: undefined, unknownDelay: true }),
				now: new Date("2024-03-20T11:00:00.000Z"),
			});
			await act(async () => {});

			expect(result.current.isFavorite).toBe(true);
		});

		it("keeps its favorite while the board shows it as cancelled", async () => {
			storage.favorites = { "123": { ...savedFavorite } };
			const cancelled = late({ liveEstimateTime: undefined, cancelled: true });
			const { result, rerender } = renderFavorite({
				train: cancelled,
				now: new Date("2024-03-20T10:29:00.000Z"),
			});
			await act(async () => {});
			expect(result.current.isFavorite).toBe(true);

			rerender({ train: cancelled, now: new Date("2024-03-20T10:30:01.000Z") });
			await act(async () => {});
			expect(result.current.isFavorite).toBe(false);
			expect(storage.favorites).toEqual({});
		});

		it("can still get alerts while the delay is unknown", async () => {
			const { result } = renderFavorite({
				train: late({ liveEstimateTime: undefined, unknownDelay: true }),
				now: new Date("2024-03-20T10:30:00.000Z"),
			});

			await toggle(result.current.toggleFavorite);

			// As long as the board shows the train, and 10 minutes more
			expect(onFavoriteAdded).toHaveBeenCalledWith(
				mockAlertTarget,
				"2024-03-20T12:10:00.000Z",
			);
		});
	});

	it("leaves the favorite alone when tomorrow's train has the same number", async () => {
		storage.favorites = { "123": { ...savedFavorite } };
		const tomorrowsTrain = {
			...train,
			timeTableRows: [
				{
					...train.timeTableRows[0],
					scheduledTime: "2024-03-21T10:00:00.000Z",
					liveEstimateTime: undefined,
					commercialTrack: "2",
				},
			],
		};
		const { result, rerender } = renderFavorite({ train: tomorrowsTrain });
		await act(async () => {});
		expect(result.current.isFavorite).toBe(false);
		expect(storage.favorites).toEqual({ "123": savedFavorite });

		// Today's train may be late and still need it
		rerender({ train: tomorrowsTrain, now: afterExpiry });
		await act(async () => {});
		expect(storage.favorites).toEqual({ "123": savedFavorite });
	});

	it("toggleFavorite saves the favorite and registers the alert target", async () => {
		const { result } = renderFavorite();

		await toggle(result.current.toggleFavorite);

		expect(result.current.isFavorite).toBe(true);
		expect(setFavorite).toHaveBeenCalledWith(
			"123",
			expect.objectContaining({ alertTarget: mockAlertTarget, removeAfter }),
		);
		expect(onFavoriteAdded).toHaveBeenCalledWith(mockAlertTarget, removeAfter);
	});

	it("passes the route's station names to the alert target", async () => {
		const { result } = renderFavorite({
			fromName: "Helsinki",
			toName: "Tampere",
		});

		await toggle(result.current.toggleFavorite);

		expect(buildAlertTarget).toHaveBeenCalledWith(train, "HKI", "TPE", {
			from: "Helsinki",
			to: "Tampere",
		});
	});

	it("saves without registering when there is no alert target", async () => {
		vi.mocked(buildAlertTarget).mockReturnValueOnce(null);
		const { result } = renderFavorite();

		await toggle(result.current.toggleFavorite);

		expect(storage.favorites).toHaveProperty("123");
		expect(onFavoriteAdded).not.toHaveBeenCalled();
	});

	it("still saves when buildAlertTarget throws", async () => {
		vi.spyOn(console, "warn").mockImplementation(() => {});
		vi.mocked(buildAlertTarget).mockImplementationOnce(() => {
			throw new TypeError("boom");
		});
		const { result } = renderFavorite();

		await toggle(result.current.toggleFavorite);

		expect(setFavorite).toHaveBeenCalledWith(
			"123",
			expect.not.objectContaining({ alertTarget: expect.anything() }),
		);
		expect(onFavoriteAdded).not.toHaveBeenCalled();
		expect(result.current.isFavorite).toBe(true);
	});

	it("toggling off unsubscribes with the saved target", async () => {
		storage.favorites = { "123": { ...savedFavorite } };
		const { result } = renderFavorite();
		expect(result.current.isFavorite).toBe(true);

		await toggle(result.current.toggleFavorite);

		expect(removeFavorite).toHaveBeenCalledWith("123");
		expect(unsubscribeTrainAlerts).toHaveBeenCalledWith(mockAlertTarget);
		expect(result.current.isFavorite).toBe(false);
	});

	it("toggling off a favorite without an alert target unsubscribes nothing", async () => {
		storage.favorites = { "123": { ...savedFavorite, alertTarget: undefined } };
		const { result } = renderFavorite();

		await toggle(result.current.toggleFavorite);

		expect(storage.favorites).toEqual({});
		expect(unsubscribeTrainAlerts).not.toHaveBeenCalled();
	});

	it("reverts isFavorite and says so when saving fails", async () => {
		vi.spyOn(console, "warn").mockImplementation(() => {});
		vi.mocked(setFavorite).mockRejectedValueOnce(new Error("quota"));
		const { result } = renderFavorite();

		await toggle(result.current.toggleFavorite);

		expect(setFavorite).toHaveBeenCalled();
		await waitFor(() => expect(result.current.isFavorite).toBe(false));
		expect(onFavoriteAdded).not.toHaveBeenCalled();
		expect(showToast).toHaveBeenCalledWith("favoriteFailed", "warning");
	});

	it("keeps the favorite and says so when removing fails", async () => {
		vi.spyOn(console, "warn").mockImplementation(() => {});
		storage.favorites = { "123": { ...savedFavorite } };
		vi.mocked(removeFavorite).mockRejectedValueOnce(new Error("quota"));
		const { result } = renderFavorite();

		await toggle(result.current.toggleFavorite);

		await waitFor(() => expect(result.current.isFavorite).toBe(true));
		expect(unsubscribeTrainAlerts).not.toHaveBeenCalled();
		expect(showToast).toHaveBeenCalledWith("favoriteFailed", "warning");
	});

	it("drops an expired favorite", () => {
		storage.favorites = { "123": { ...savedFavorite } };
		const { result, rerender } = renderFavorite();
		expect(result.current.isFavorite).toBe(true);

		rerender({ now: afterExpiry });

		expect(result.current.isFavorite).toBe(false);
		expect(removeFavorite).toHaveBeenCalledWith("123");
	});
});
