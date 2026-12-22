import { act, renderHook, waitFor } from "@testing-library/preact";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
	buildAlertTarget,
	onFavoriteAdded,
	unsubscribeTrainAlerts,
} from "@/utils/pushAlerts";
import {
	getFavoritesSync,
	initStorage,
	removeFavorite,
	setFavorite,
} from "@/utils/storage";
import type { Train } from "../../types";
import { useTrainFavorite } from "../useTrainFavorite";

vi.mock("@/utils/storage", () => ({
	initStorage: vi.fn(() => Promise.resolve()),
	getFavoritesSync: vi.fn(() => ({})),
	setFavorite: vi.fn(() => Promise.resolve()),
	removeFavorite: vi.fn(() => Promise.resolve()),
	updateFavorite: vi.fn(() => Promise.resolve()),
}));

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

const renderFavorite = (now = new Date("2024-03-20T09:55:00.000Z")) =>
	renderHook(() =>
		useTrainFavorite({
			train,
			stationCode: "HKI",
			destinationCode: "TPE",
			now,
		}),
	);

const toggle = async (toggleFavorite: () => void) => {
	await act(async () => {
		toggleFavorite();
	});
};

describe("useTrainFavorite", () => {
	beforeEach(() => {
		vi.clearAllMocks();
		vi.mocked(getFavoritesSync).mockReturnValue({});
	});

	afterEach(() => {
		vi.restoreAllMocks();
	});

	it("marks a saved favorite as soon as the storage has loaded", async () => {
		let finishLoading = () => {};
		vi.mocked(initStorage).mockReturnValueOnce(
			new Promise((resolve) => {
				finishLoading = resolve;
			}),
		);
		vi.mocked(getFavoritesSync).mockReturnValue({});
		const { result } = renderFavorite();
		expect(result.current.isFavorite).toBe(false);

		vi.mocked(getFavoritesSync).mockReturnValue({ "123": savedFavorite });
		await act(async () => finishLoading());

		expect(result.current.isFavorite).toBe(true);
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
		vi.mocked(getFavoritesSync).mockReturnValue({ "123": savedFavorite });
		const { result } = renderFavorite();
		expect(result.current.isFavorite).toBe(true);

		await toggle(result.current.toggleFavorite);

		expect(removeFavorite).toHaveBeenCalledWith("123");
		expect(unsubscribeTrainAlerts).toHaveBeenCalledWith(mockAlertTarget);
		expect(result.current.isFavorite).toBe(false);
	});

	it("reverts isFavorite when saving fails", async () => {
		vi.spyOn(console, "warn").mockImplementation(() => {});
		vi.mocked(setFavorite).mockRejectedValueOnce(new Error("quota"));
		const { result } = renderFavorite();

		await toggle(result.current.toggleFavorite);

		expect(setFavorite).toHaveBeenCalled();
		await waitFor(() => expect(result.current.isFavorite).toBe(false));
		expect(onFavoriteAdded).not.toHaveBeenCalled();
	});

	it("drops an expired favorite", () => {
		vi.mocked(getFavoritesSync).mockReturnValue({ "123": savedFavorite });
		const { result, rerender } = renderHook(
			({ now }) =>
				useTrainFavorite({
					train,
					stationCode: "HKI",
					destinationCode: "TPE",
					now,
				}),
			{ initialProps: { now: new Date("2024-03-20T09:55:00.000Z") } },
		);
		expect(result.current.isFavorite).toBe(true);

		rerender({ now: new Date("2024-03-20T10:11:00.000Z") });

		expect(result.current.isFavorite).toBe(false);
		expect(removeFavorite).toHaveBeenCalledWith("123");
	});
});
