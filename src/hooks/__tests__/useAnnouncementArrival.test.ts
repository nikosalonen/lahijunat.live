import { act, renderHook } from "@testing-library/preact";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { __resetAnnouncementArrivalsForTests } from "@/utils/announcementArrivals";
import type { ActiveMessage } from "@/utils/passengerInfo";
import { showToast } from "@/utils/toast";
import type { Train } from "../../types";
import { useAnnouncementArrival } from "../useAnnouncementArrival";

vi.mock("@/utils/toast", () => ({
	showToast: vi.fn(),
	TOAST_EVENT: "show-toast",
}));

const train = {
	trainNumber: "123",
	commuterLineID: "A",
	timeTableRows: [
		{
			stationShortCode: "HKI",
			type: "DEPARTURE",
			scheduledTime: "2024-03-20T10:00:00.000Z",
		},
	],
} as Train;

// Starts long after the test run began, so it counts as newly arrived
const messages: ActiveMessage[] = [
	{
		id: "msg-arrived",
		text: "Ajetaan poikkeuksellisesti vain yhdellä junayksiköllä.",
		trainNumber: 123,
		trainDepartureDate: "2024-03-20",
		startValidity: "2099-01-01T00:00:00.000Z",
		endValidity: "2099-01-02T00:00:00.000Z",
	},
];

const renderArrival = (isFavorite?: boolean) =>
	renderHook(() =>
		useAnnouncementArrival({
			train,
			stationCode: "HKI",
			messages,
			isFavorite,
		}),
	);

describe("useAnnouncementArrival", () => {
	beforeEach(() => {
		vi.clearAllMocks();
		vi.useFakeTimers();
	});

	afterEach(() => {
		vi.useRealTimers();
		__resetAnnouncementArrivalsForTests();
	});

	it("toasts a new announcement on a favorite", () => {
		renderArrival(true);

		expect(showToast).toHaveBeenCalledWith(
			expect.stringContaining(messages[0].text),
			"warning",
			expect.any(Number),
		);
	});

	it("no toast for other trains", () => {
		renderArrival(false);

		expect(showToast).not.toHaveBeenCalled();
	});

	it("still toasts when the station board showed the announcement first", () => {
		const station = renderArrival();
		expect(station.result.current.justArrived).toBe(true);
		station.unmount();

		renderArrival(true);

		expect(showToast).toHaveBeenCalledTimes(1);
	});

	it("justArrived turns false after 2000 ms", () => {
		const { result } = renderArrival(false);
		expect(result.current.justArrived).toBe(true);

		act(() => {
			vi.advanceTimersByTime(1999);
		});
		expect(result.current.justArrived).toBe(true);

		act(() => {
			vi.advanceTimersByTime(1);
		});
		expect(result.current.justArrived).toBe(false);
	});
});
