import { act, renderHook } from "@testing-library/preact";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Station, Train } from "../../types";
import {
	fetchActivePassengerMessages,
	fetchAllStationNames,
} from "../../utils/api";
import type { PassengerInformationMessage } from "../../utils/passengerInfo";
import { getMessageKey, usePassengerMessages } from "../usePassengerMessages";

vi.mock("../../utils/api", () => ({
	fetchActivePassengerMessages: vi.fn(),
	fetchAllStationNames: vi.fn(),
}));

const now = new Date("2026-12-22T10:00:00.000Z");
const MINUTE = 60_000;

const stations: Station[] = [
	{
		shortCode: "HKI",
		name: "Helsinki",
		location: { latitude: 60, longitude: 25 },
	},
];

const train = (trainNumber: string, originDepartureTime: string) =>
	({ trainNumber, originDepartureTime, timeTableRows: [] }) as unknown as Train;

// Left its first station before midnight in Helsinki
const nightTrain = train("9501", "2026-12-21T21:50:00.000Z");

const message = (
	id: string,
	changes: Partial<PassengerInformationMessage> = {},
): PassengerInformationMessage => ({
	id,
	startValidity: "2026-12-01T00:00:00.000Z",
	endValidity: "2026-12-31T00:00:00.000Z",
	trainNumber: null,
	trainDepartureDate: null,
	stations: [],
	video: { text: { fi: `Tiedote ${id}`, sv: null, en: null } },
	...changes,
});

const advance = (ms: number) =>
	act(async () => {
		await vi.advanceTimersByTimeAsync(ms);
	});

interface Props {
	trains?: Train[];
	hasTrains?: boolean;
	isPageVisible?: boolean;
}

const setup = async (initialProps: Props = {}) => {
	const hook = renderHook(
		(props: Props) =>
			usePassengerMessages({
				stationCodes: ["HKI", "KE"],
				trains: [nightTrain],
				hasTrains: true,
				stations,
				now,
				isPageVisible: true,
				...props,
			}),
		{ initialProps },
	);
	await advance(0);
	// The names of the stations are loaded after the messages
	await advance(0);
	return hook;
};

describe("usePassengerMessages", () => {
	beforeEach(() => {
		vi.useFakeTimers({ now });
		vi.clearAllMocks();
		vi.mocked(fetchActivePassengerMessages).mockResolvedValue([]);
		vi.mocked(fetchAllStationNames).mockResolvedValue(new Map());
	});

	afterEach(() => {
		vi.useRealTimers();
		vi.restoreAllMocks();
	});

	it("tells apart general messages and those of one train", async () => {
		vi.mocked(fetchActivePassengerMessages).mockResolvedValue([
			message("route"),
			message("train", {
				trainNumber: 9501,
				trainDepartureDate: "2026-12-21",
			}),
			message("tomorrow's train", {
				trainNumber: 9501,
				trainDepartureDate: "2026-12-22",
			}),
		]);

		const { result } = await setup();

		expect(result.current.general.map(({ id }) => id)).toEqual(["route"]);
		expect(
			result.current.perTrain
				.get(getMessageKey(nightTrain) as string)
				?.map(({ id }) => id),
		).toEqual(["train"]);
	});

	it("asks for the days on which the trains started", async () => {
		await setup({
			trains: [nightTrain, train("9502", "2026-12-22T10:10:00.000Z")],
		});

		expect(fetchActivePassengerMessages).toHaveBeenCalledWith({
			stationCodes: ["HKI", "KE"],
			departureDates: ["2026-12-21", "2026-12-22"],
		});
	});

	it("asks every minute, and every 5 minutes when no train runs", async () => {
		const { rerender } = await setup();
		vi.mocked(fetchActivePassengerMessages).mockClear();
		await advance(MINUTE);
		expect(fetchActivePassengerMessages).toHaveBeenCalled();

		rerender({ trains: [], hasTrains: false });
		await advance(0);
		vi.mocked(fetchActivePassengerMessages).mockClear();
		await advance(5 * MINUTE - 1);
		expect(fetchActivePassengerMessages).not.toHaveBeenCalled();
		await advance(1);
		expect(fetchActivePassengerMessages).toHaveBeenCalled();
	});

	it("asks for nothing while the page is hidden", async () => {
		const { rerender } = await setup({ isPageVisible: false });
		await advance(10 * MINUTE);
		expect(fetchActivePassengerMessages).not.toHaveBeenCalled();

		rerender({ isPageVisible: true });
		await advance(0);
		expect(fetchActivePassengerMessages).toHaveBeenCalled();
	});

	it("shows a closure notice at any hour when no train runs", async () => {
		const nightOnly = message("closure");
		if (nightOnly.video) {
			nightOnly.video.deliveryRules = {
				startDateTime: nightOnly.startValidity,
				endDateTime: nightOnly.endValidity,
				startTime: "1:00",
				endTime: "2:00",
				weekDays: [],
				deliveryType: "WHEN",
			};
		}
		vi.mocked(fetchActivePassengerMessages).mockResolvedValue([nightOnly]);

		const { result, rerender } = await setup();
		expect(result.current.general).toEqual([]);

		// The reader has hidden every train that still runs
		rerender({ trains: [], hasTrains: true });
		expect(result.current.general).toEqual([]);

		rerender({ trains: [], hasTrains: false });
		expect(result.current.general.map(({ id }) => id)).toEqual(["closure"]);
	});

	it("names stations outside the commuter list from the full list", async () => {
		vi.mocked(fetchAllStationNames).mockResolvedValue(
			new Map([["TPE", "Tampere"]]),
		);
		vi.mocked(fetchActivePassengerMessages).mockResolvedValue([
			message("route", { stations: ["HKI", "TPE", "XYZ"] }),
		]);

		const { result } = await setup();

		expect(result.current.general[0].stationNames).toEqual([
			"Helsinki",
			"Tampere",
			"XYZ",
		]);
	});
});
