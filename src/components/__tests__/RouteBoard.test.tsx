import {
	act,
	cleanup,
	fireEvent,
	render,
	screen,
	within,
} from "@testing-library/preact";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
	fetchActivePassengerMessages,
	fetchAllStationNames,
	fetchTrains,
	getSavedTrains,
} from "@/utils/api";
import type { PassengerInformationMessage } from "@/utils/passengerInfo";
import { buildAlertTarget } from "@/utils/pushAlerts";
import { getFavoritesSync, removeFavorite, setFavorite } from "@/utils/storage";
import type { Station, TimeTableRow, Train } from "../../types";
import FlipText from "../FlipText";
import RouteBoard from "../RouteBoard";

vi.mock("@/utils/api", () => ({
	fetchTrains: vi.fn(),
	fetchActivePassengerMessages: vi.fn(),
	fetchAllStationNames: vi.fn(),
	getSavedTrains: vi.fn(() => null),
}));

vi.mock("@/utils/pushAlerts", () => ({
	buildAlertTarget: vi.fn(() => null),
	onFavoriteAdded: vi.fn(() => Promise.resolve()),
	unsubscribeTrainAlerts: vi.fn(() => Promise.resolve()),
}));

// The real component, wrapped so a test can count how often rows are drawn
vi.mock("../FlipText", async (importOriginal) => {
	const original = await importOriginal<typeof import("../FlipText")>();
	return { default: vi.fn(original.default) };
});

const MINUTE = 60_000;
// 10.41 in Helsinki
const start = new Date("2026-12-22T08:41:00.000Z");

/** An ISO time the given number of minutes after the test starts. */
const at = (minutes: number) =>
	new Date(start.getTime() + minutes * MINUTE).toISOString();

const station = (shortCode: string, name: string): Station => ({
	shortCode,
	name,
	location: { latitude: 60, longitude: 25 },
});

const stations = [
	station("HKI", "Helsinki"),
	station("KE", "Kerava"),
	station("RI", "Riihimäki"),
];

const stop = (
	stationShortCode: string,
	type: "DEPARTURE" | "ARRIVAL",
	minutes: number,
	changes: Partial<TimeTableRow> = {},
): TimeTableRow => ({
	stationShortCode,
	type,
	trainStopping: true,
	commercialStop: true,
	commercialTrack: "1",
	cancelled: false,
	scheduledTime: at(minutes),
	...changes,
});

/** A train from Helsinki to Kerava that leaves `minutes` after the start. */
const train = (
	trainNumber: string,
	minutes: number,
	{
		duration = 30,
		departure = {},
		later = [],
		...changes
	}: Partial<Train> & {
		duration?: number;
		departure?: Partial<TimeTableRow>;
		/** Stops after Kerava. */
		later?: string[];
	} = {},
): Train => ({
	operatorUICCode: "10",
	trainCategory: "Commuter",
	trainType: "HL",
	cancelled: false,
	commuterLineID: "K",
	trainNumber,
	timeTableRows: [
		stop("HKI", "DEPARTURE", minutes, departure),
		stop("KE", "ARRIVAL", minutes + duration),
		...later.map((code) => stop(code, "ARRIVAL", minutes + duration + 30)),
	],
	...changes,
});

const notice = (
	id: string,
	text: string,
	trainNumber: number | null = null,
): PassengerInformationMessage => ({
	id,
	startValidity: "2026-12-01T00:00:00.000Z",
	endValidity: "2026-12-31T00:00:00.000Z",
	trainNumber,
	trainDepartureDate: trainNumber === null ? null : "2026-12-22",
	stations: [],
	video: { text: { fi: text, sv: null, en: null } },
});

const answerWith = (...trains: Train[]) =>
	vi.mocked(fetchTrains).mockImplementation(async () => ({
		trains: [...trains],
		fetchedAt: Date.now(),
		isFallback: false,
	}));

const failToLoad = () => {
	vi.spyOn(console, "error").mockImplementation(() => {});
	// The text is Safari's
	vi.mocked(fetchTrains).mockRejectedValue(new TypeError("Load failed"));
};

/** Second by second, because the board is only drawn when an `act` ends. */
const advance = async (ms: number) => {
	for (let left = ms; left > 0; left -= 1000) {
		await act(async () => {
			await vi.advanceTimersByTimeAsync(Math.min(left, 1000));
		});
	}
};

/** Lets answers that are already there arrive, one after the other. */
const settle = async () => {
	for (let i = 0; i < 3; i++) await act(async () => {});
};

const setVisibility = (visibility: "visible" | "hidden") =>
	act(async () => {
		Object.defineProperty(document, "visibilityState", {
			configurable: true,
			get: () => visibility,
		});
		document.dispatchEvent(new Event("visibilitychange"));
	});

/** Taps the column labels. */
const refresh = async () => {
	fireEvent.click(
		screen.getByRole("button", { name: "Päivitä napauttamalla" }),
	);
	await settle();
};

const renderBoard = async (
	props: Partial<Parameters<typeof RouteBoard>[0]> = {},
) => {
	const board = (changes = {}) => (
		<RouteBoard
			stationCode="HKI"
			destinationCode="KE"
			stations={stations}
			hideSlowTrains={false}
			{...props}
			{...changes}
		/>
	);
	const view = render(board());
	await settle();
	const row = (trainNumber: string) =>
		view.container.querySelector<HTMLElement>(
			`[data-train-number="${trainNumber}"]`,
		);
	return {
		...view,
		row,
		openButton: (trainNumber: string) =>
			within(row(trainNumber) as HTMLElement).getByRole("button", {
				name: /-juna, /,
			}),
		trainNumbers: () =>
			[...view.container.querySelectorAll("[data-train-number]")].map((item) =>
				item.getAttribute("data-train-number"),
			),
		update: async (changes: Partial<Parameters<typeof RouteBoard>[0]>) => {
			view.rerender(board(changes));
			await settle();
		},
	};
};

const saveFavorite = (trainNumber: string) =>
	act(async () => {
		await setFavorite(trainNumber, {
			highlighted: true,
			removeAfter: at(120),
			journeyKey: `${trainNumber}-HKI-KE`,
			track: "1",
		});
	});

const vibrate = vi.fn();

beforeEach(() => {
	vi.useFakeTimers({ now: start });
	vi.spyOn(console, "log").mockImplementation(() => {});
	localStorage.clear();
	vi.clearAllMocks();
	answerWith(train("1", 10));
	vi.mocked(fetchActivePassengerMessages).mockResolvedValue([]);
	vi.mocked(fetchAllStationNames).mockResolvedValue(new Map());
	Object.defineProperty(navigator, "vibrate", {
		configurable: true,
		value: vibrate,
	});
});

afterEach(async () => {
	cleanup();
	await setVisibility("visible");
	for (const trainNumber of Object.keys(getFavoritesSync())) {
		await removeFavorite(trainNumber);
	}
	Reflect.deleteProperty(navigator, "vibrate");
	vi.useRealTimers();
	vi.restoreAllMocks();
});

describe("order", () => {
	it("favorites come first, then by live departure time", async () => {
		await saveFavorite("3");
		answerWith(
			train("1", 10, {
				departure: { liveEstimateTime: at(25), differenceInMinutes: 15 },
			}),
			train("2", 20),
			train("3", 40),
			train("4", 30),
		);

		const { trainNumbers } = await renderBoard();

		expect(trainNumbers()).toEqual(["3", "2", "1", "4"]);
	});

	it("tomorrow's train with a favorite's number stays in its place", async () => {
		await saveFavorite("9");
		answerWith(train("2", 20), train("9", 24 * 60 + 5));

		const { row, trainNumbers } = await renderBoard();

		expect(trainNumbers()).toEqual(["2", "9"]);
		expect(
			within(row("9") as HTMLElement).queryByTestId("favorite-heart"),
		).not.toBeInTheDocument();
	});

	it("a train moves to the top when it becomes a favorite, and back", async () => {
		answerWith(train("1", 10), train("2", 20));
		const { row, trainNumbers } = await renderBoard();
		const badge = () =>
			within(row("2") as HTMLElement).getByLabelText(/suosik/);

		fireEvent.click(badge());
		await settle();
		expect(trainNumbers()).toEqual(["2", "1"]);

		fireEvent.click(badge());
		await settle();
		expect(trainNumbers()).toEqual(["1", "2"]);
	});

	describe("the move", () => {
		const animate = vi.fn();
		const originalAnimate = Element.prototype.animate;

		beforeEach(() => {
			Element.prototype.animate = animate;
			// jsdom does no layout, so place each row by its order
			vi.spyOn(
				HTMLElement.prototype,
				"getBoundingClientRect",
			).mockImplementation(function (this: HTMLElement) {
				const index = [...(this.parentElement?.children ?? [])].indexOf(this);
				return { top: index * 58 } as DOMRect;
			});
			answerWith(train("1", 10), train("2", 20), train("3", 30));
		});

		afterEach(() => {
			Element.prototype.animate = originalAnimate;
		});

		it("rows glide to their new places", async () => {
			const { row } = await renderBoard();

			await saveFavorite("2");

			const moves = animate.mock.contexts.map((item, index) => [
				(item as HTMLElement).dataset.trainNumber,
				animate.mock.calls[index][0][0].transform,
			]);
			expect(row("2")).toBeInTheDocument();
			expect(moves).toEqual([
				["2", "translateY(58px)"],
				["1", "translateY(-58px)"],
			]);
		});

		it("nothing glides for readers who want less motion", async () => {
			vi.spyOn(window, "matchMedia").mockImplementation(
				(query) =>
					({ matches: query.includes("reduced-motion") }) as MediaQueryList,
			);
			const { trainNumbers } = await renderBoard();

			await saveFavorite("2");

			expect(trainNumbers()).toEqual(["2", "1", "3"]);
			expect(animate).not.toHaveBeenCalled();
		});
	});
});

describe("rows", () => {
	it("opening a row closes the other one", async () => {
		answerWith(train("1", 10), train("2", 20));
		const { openButton } = await renderBoard();

		fireEvent.click(openButton("1"));
		expect(openButton("1")).toHaveAttribute("aria-expanded", "true");

		fireEvent.click(openButton("2"));
		expect(openButton("1")).toHaveAttribute("aria-expanded", "false");
		expect(openButton("2")).toHaveAttribute("aria-expanded", "true");

		fireEvent.click(openButton("2"));
		expect(openButton("2")).toHaveAttribute("aria-expanded", "false");
	});

	it("opening a row vibrates, closing it does not", async () => {
		const { openButton } = await renderBoard();
		await advance(100);
		expect(vibrate).not.toHaveBeenCalled();

		fireEvent.click(openButton("1"));
		await advance(100);
		expect(vibrate).toHaveBeenCalledTimes(1);

		fireEvent.click(openButton("1"));
		await advance(100);
		expect(vibrate).toHaveBeenCalledTimes(1);
	});

	it("a clock tick that changes nothing in a row does not redraw it", async () => {
		answerWith(train("1", 10.5));
		vi.mocked(fetchActivePassengerMessages).mockResolvedValue([
			notice("msg-1", "Juna on täynnä.", 1),
		]);
		const { getByTestId } = await renderBoard();
		await advance(500);
		expect(getByTestId("announcement-icon")).toBeInTheDocument();
		const drawn = vi.mocked(FlipText).mock.calls.length;
		expect(drawn).toBeGreaterThan(0);

		await advance(5000);
		expect(FlipText).toHaveBeenCalledTimes(drawn);

		// 10 → 9 minutes left
		await advance(MINUTE);
		expect(vi.mocked(FlipText).mock.calls.length).toBeGreaterThan(drawn);
	});

	it("names a final stop from the reader's stations", async () => {
		answerWith(train("1", 10, { later: ["RI"] }));

		const { row } = await renderBoard();

		expect(row("1")).toHaveTextContent("Riihimäki");
		expect(fetchAllStationNames).not.toHaveBeenCalled();
	});

	it("names a final stop outside them from the full list, or by its code", async () => {
		vi.mocked(fetchAllStationNames)
			.mockRejectedValueOnce(new Error("offline"))
			.mockResolvedValue(new Map([["TPE", "Tampere"]]));
		answerWith(train("1", 10, { later: ["TPE"] }));

		const { row } = await renderBoard();
		expect(row("1")).toHaveTextContent("TPE");

		// The next refresh asks again
		await refresh();
		expect(row("1")).toHaveTextContent("Tampere");
		expect(fetchAllStationNames).toHaveBeenCalledTimes(2);
	});

	it("gives the push alert the names of the reader's stations", async () => {
		const { row } = await renderBoard();

		fireEvent.click(
			within(row("1") as HTMLElement).getByLabelText("Lisää suosikiksi"),
		);
		await settle();

		expect(buildAlertTarget).toHaveBeenCalledWith(
			expect.objectContaining({ trainNumber: "1" }),
			"HKI",
			"KE",
			{ from: "Helsinki", to: "Kerava" },
		);
	});
});

describe("departed trains", () => {
	it("hides long-gone trains before the refresh returns", async () => {
		answerWith(train("1", 2), train("2", 90));
		const { trainNumbers } = await renderBoard();
		expect(trainNumbers()).toEqual(["1", "2"]);
		await setVisibility("hidden");

		// The app wakes an hour after train 1 left, and the network is slow
		vi.setSystemTime(at(62));
		vi.mocked(fetchTrains).mockReturnValue(new Promise(() => {}));
		await setVisibility("visible");

		expect(trainNumbers()).toEqual(["2"]);
	});

	it("keeps a train at the platform until its departure is reported, then fades it out", async () => {
		answerWith(train("1", 1), train("2", 20));
		const { row, trainNumbers } = await renderBoard();

		await advance(MINUTE + 50_000);
		expect(row("1")).not.toHaveClass("grayscale");
		expect(row("1")).toHaveTextContent("0 min");

		answerWith(
			train("1", 1, { departure: { actualTime: at(1.8) } }),
			train("2", 20),
		);
		// The next poll brings the report
		await advance(16_000);
		expect(trainNumbers()).toEqual(["2"]);
	});

	it("fades a train out after 2 minutes when no report comes", async () => {
		answerWith(train("1", 1), train("2", 20));
		const { row, trainNumbers } = await renderBoard();

		await advance(3 * MINUTE + 1000);
		expect(row("1")).toHaveClass("grayscale");

		await advance(4000);
		expect(trainNumbers()).toEqual(["2"]);
	});

	it("keeps a train that is late by an unknown time", async () => {
		answerWith(
			train("1", -72, { departure: { unknownDelay: true } }),
			train("2", 20),
		);
		const { row, trainNumbers } = await renderBoard();
		expect(trainNumbers()).toEqual(["1", "2"]);
		expect(row("1")).toHaveTextContent("Myöhässä");
	});

	it("a second message that the same row has faded changes nothing", async () => {
		answerWith(train("1", 1), train("2", 20));
		const { row, trainNumbers } = await renderBoard();
		await advance(3 * MINUTE + 3000);
		const faded = row("1") as HTMLElement;

		act(() => {
			fireEvent.transitionEnd(faded, { propertyName: "opacity" });
			fireEvent.transitionEnd(faded, { propertyName: "opacity" });
		});

		expect(trainNumbers()).toEqual(["2"]);
	});

	it("shows a train again when new data says it has not left", async () => {
		answerWith(train("1", 1), train("2", 20));
		const { row, trainNumbers } = await renderBoard();
		await advance(3 * MINUTE + 8000);
		expect(trainNumbers()).toEqual(["2"]);

		answerWith(
			train("1", 1, {
				departure: { liveEstimateTime: at(5), differenceInMinutes: 4 },
			}),
			train("2", 20),
		);
		await refresh();
		expect(trainNumbers()).toEqual(["1", "2"]);

		// It fades out again when it does leave, instead of disappearing
		await advance(4 * MINUTE - 7000);
		expect(row("1")).toHaveClass("grayscale");
	});
});

it("shows the saved trains at once when the route opens again", async () => {
	vi.mocked(getSavedTrains).mockReturnValueOnce({
		trains: [train("1", 10)],
		fetchedAt: Date.now() - 5 * MINUTE,
		isFallback: true,
	});
	vi.mocked(fetchTrains).mockReturnValue(new Promise(() => {}));

	const { trainNumbers, container } = await renderBoard();

	expect(getSavedTrains).toHaveBeenCalledWith("HKI", "KE");
	expect(trainNumbers()).toEqual(["1"]);
	expect(container.querySelector('[aria-busy="true"]')).toBeNull();
});

describe("old data", () => {
	it('shows "Päivitys ei onnistu. Tiedot klo 10.41." and no refresh bar when data is old', async () => {
		const { getByText, getByTestId, queryByTestId, trainNumbers } =
			await renderBoard();
		expect(getByTestId("refresh-bar")).toBeInTheDocument();

		failToLoad();
		await advance(2 * MINUTE + 1000);

		expect(
			getByText("Päivitys ei onnistu. Tiedot klo 10.41."),
		).toBeInTheDocument();
		expect(queryByTestId("refresh-bar")).not.toBeInTheDocument();
		expect(trainNumbers()).toEqual(["1"]);

		answerWith(train("1", 10));
		await advance(MINUTE);
		expect(getByTestId("refresh-bar")).toBeInTheDocument();
	});

	it("still says so when all the old trains have left", async () => {
		const { getByText, queryByText, trainNumbers } = await renderBoard();

		failToLoad();
		await advance(13 * MINUTE);

		expect(trainNumbers()).toEqual([]);
		expect(
			getByText("Päivitys ei onnistu. Tiedot klo 10.41."),
		).toBeInTheDocument();
		// Nobody knows what runs now
		expect(queryByText(/ei kulje junia/)).not.toBeInTheDocument();
	});

	it("puts the text in a status region that is always there", async () => {
		const { getByText, getByTestId } = await renderBoard();
		const region = getByTestId("old-data");
		expect(region).toHaveAttribute("role", "status");
		expect(region).toBeEmptyDOMElement();

		failToLoad();
		await advance(2 * MINUTE + 1000);

		expect(region).toContainElement(getByText(/Päivitys ei onnistu/));
	});

	it("the refresh bar runs for one interval and starts over with each refresh", async () => {
		const { getByTestId } = await renderBoard();
		const bar = getByTestId("refresh-bar").firstElementChild as HTMLElement;
		// A train leaves in 10 minutes, so the board asks every 30 seconds
		expect(bar.style.animationDuration).toBe("30000ms");

		await advance(5000);
		expect(getByTestId("refresh-bar").firstElementChild).toBe(bar);

		await refresh();
		expect(getByTestId("refresh-bar").firstElementChild).not.toBe(bar);
	});

	it("a tap on the refresh bar refreshes too", async () => {
		const { getByTestId } = await renderBoard();
		expect(fetchTrains).toHaveBeenCalledTimes(1);

		fireEvent.click(getByTestId("refresh-bar"));
		await settle();

		expect(fetchTrains).toHaveBeenCalledTimes(2);
		expect(vibrate).toHaveBeenCalledTimes(1);
	});
});

describe("slow trains", () => {
	const usual = [train("1", 10), train("2", 20), train("3", 30)];
	const slow = (trainNumber: string, minutes: number) =>
		train(trainNumber, minutes, { duration: 45 });

	it("hides slow trains and says how many", async () => {
		answerWith(...usual, slow("4", 15), slow("5", 25));
		const { getByText, queryByText, trainNumbers, update } = await renderBoard({
			hideSlowTrains: true,
		});

		expect(trainNumbers()).toEqual(["1", "2", "3"]);
		expect(getByText("Hitaita junia piilotettu: 2")).toBeInTheDocument();

		await update({ hideSlowTrains: false });
		expect(trainNumbers()).toEqual(["1", "4", "2", "5", "3"]);
		expect(queryByText(/piilotettu/)).not.toBeInTheDocument();
	});

	it("says nothing when there is no slow train to hide", async () => {
		answerWith(...usual);

		const { queryByText } = await renderBoard({ hideSlowTrains: true });

		expect(queryByText(/piilotettu/)).not.toBeInTheDocument();
	});

	it("does not count a slow train that has left", async () => {
		answerWith(...usual, slow("4", 1), slow("5", 25));
		const { getByText } = await renderBoard({ hideSlowTrains: true });

		await advance(3 * MINUTE + 1000);

		expect(getByText("Hitaita junia piilotettu: 1")).toBeInTheDocument();
	});

	it("never hides a favorite, and does not count it", async () => {
		await saveFavorite("4");
		answerWith(...usual, slow("4", 15), slow("5", 25));

		const { getByText, trainNumbers } = await renderBoard({
			hideSlowTrains: true,
		});

		expect(trainNumbers()).toEqual(["4", "1", "2", "3"]);
		expect(getByText("Hitaita junia piilotettu: 1")).toBeInTheDocument();
	});

	it("shows a slow train as soon as it is a favorite, and hides it again after", async () => {
		answerWith(...usual, slow("4", 15));
		const { getByText, queryByText, row, trainNumbers } = await renderBoard({
			hideSlowTrains: true,
		});
		expect(getByText("Hitaita junia piilotettu: 1")).toBeInTheDocument();

		await saveFavorite("4");
		expect(trainNumbers()).toEqual(["4", "1", "2", "3"]);
		expect(queryByText(/piilotettu/)).not.toBeInTheDocument();
		// The new row first corrects the saved time when the favorite expires
		await settle();

		fireEvent.click(
			within(row("4") as HTMLElement).getByLabelText("Poista suosikeista"),
		);
		await settle();
		expect(trainNumbers()).toEqual(["1", "2", "3"]);
		expect(getByText("Hitaita junia piilotettu: 1")).toBeInTheDocument();
	});
});

describe("show more", () => {
	it("shows 15 more visible trains at a time", async () => {
		const trains = Array.from({ length: 40 }, (_, index) =>
			// Every tenth one is slow
			train(String(index), 10 + index, { duration: index % 10 ? 30 : 45 }),
		);
		answerWith(...trains);
		const { getByRole, queryByRole, trainNumbers } = await renderBoard({
			hideSlowTrains: true,
		});
		expect(trainNumbers()).toHaveLength(15);

		fireEvent.click(getByRole("button", { name: "Näytä lisää" }));
		expect(vibrate).toHaveBeenCalledTimes(1);
		expect(trainNumbers()).toHaveLength(30);

		fireEvent.click(getByRole("button", { name: "Näytä lisää" }));
		expect(trainNumbers()).toHaveLength(36);
		expect(
			queryByRole("button", { name: "Näytä lisää" }),
		).not.toBeInTheDocument();
	});
});

describe("without trains", () => {
	const emptyText = "Tällä välillä ei kulje junia seuraavan 24 tunnin aikana.";

	it("shows placeholder rows until the first answer", async () => {
		vi.mocked(fetchTrains).mockReturnValue(new Promise(() => {}));

		const { container, queryByText } = await renderBoard();

		expect(container.querySelector('[aria-busy="true"]')).toBeInTheDocument();
		expect(queryByText(emptyText)).not.toBeInTheDocument();
	});

	it("shows the empty text when there are no trains", async () => {
		let answer = (_: Awaited<ReturnType<typeof fetchTrains>>) => {};
		vi.mocked(fetchTrains).mockReturnValue(
			new Promise((resolve) => {
				answer = resolve;
			}),
		);
		const { getByText, getByTestId } = await renderBoard();
		const region = getByTestId("no-trains");
		expect(region).toHaveAttribute("role", "status");
		expect(region).toHaveTextContent(/^$/);

		await act(async () =>
			answer({ trains: [], fetchedAt: Date.now(), isFallback: false }),
		);

		expect(getByText(emptyText)).toBe(region);
	});

	it("shows the empty text when every train has left", async () => {
		answerWith(train("1", -50), train("2", -5));

		const { getByText, trainNumbers } = await renderBoard();

		expect(trainNumbers()).toEqual([]);
		expect(getByText(emptyText)).toBeInTheDocument();
	});

	it("shows the empty text once the last train has faded out", async () => {
		answerWith(train("1", 1));
		const { getByText, queryByText } = await renderBoard();
		expect(queryByText(emptyText)).not.toBeInTheDocument();

		await advance(3 * MINUTE + 8000);

		expect(getByText(emptyText)).toBeInTheDocument();
	});

	describe("after a return from the background", () => {
		/** Shows the page an hour later. The request stays open until answered. */
		const returnAfterAnHour = async () => {
			await setVisibility("hidden");
			vi.setSystemTime(at(62));
			let answer = (..._: Train[]) => {};
			vi.mocked(fetchTrains).mockReturnValue(
				new Promise((resolve) => {
					answer = (...trains) =>
						resolve({ trains, fetchedAt: Date.now(), isFallback: false });
				}),
			);
			await setVisibility("visible");
			await settle();
			return (...trains: Train[]) => act(async () => answer(...trains));
		};

		it("shows placeholder rows, not the empty text, when every train has left", async () => {
			answerWith(train("1", 2), train("2", 20));
			const { container, getByTestId, queryByText, trainNumbers } =
				await renderBoard();
			const placeholder = () => container.querySelector('[aria-busy="true"]');
			const answer = await returnAfterAnHour();

			expect(trainNumbers()).toEqual([]);
			expect(queryByText(emptyText)).not.toBeInTheDocument();
			expect(getByTestId("old-data")).toBeEmptyDOMElement();
			expect(placeholder()).toBeInTheDocument();

			// The old-data line takes over when the answer is slow
			await advance(6000);
			expect(getByTestId("old-data")).toHaveTextContent("Tiedot klo 10.41.");
			expect(placeholder()).not.toBeInTheDocument();
			expect(queryByText(emptyText)).not.toBeInTheDocument();

			await answer(train("3", 70));
			expect(trainNumbers()).toEqual(["3"]);
			expect(getByTestId("old-data")).toBeEmptyDOMElement();
		});

		it("shows placeholder rows when only hidden slow trains are left", async () => {
			answerWith(
				train("1", 2),
				train("2", 5),
				train("3", 80, { duration: 45 }),
			);
			const { container, getByText } = await renderBoard({
				hideSlowTrains: true,
			});
			await returnAfterAnHour();

			expect(container.querySelector('[aria-busy="true"]')).toBeInTheDocument();
			expect(getByText("Hitaita junia piilotettu: 1")).toBeInTheDocument();
		});

		it("shows the empty text once a new answer says so", async () => {
			answerWith(train("1", 2));
			const { container, getByText } = await renderBoard();
			const answer = await returnAfterAnHour();

			await answer();

			expect(getByText(emptyText)).toBeInTheDocument();
			expect(
				container.querySelector('[aria-busy="true"]'),
			).not.toBeInTheDocument();
		});
	});

	it("keeps the empty text between refreshes, which are 10 minutes apart", async () => {
		// Like the real one: a copy is good for 2 minutes and keeps its own time
		let copy = { trains: [], fetchedAt: 0, isFallback: false };
		const requestedAt: number[] = [];
		vi.mocked(fetchTrains).mockImplementation(async () => {
			if (Date.now() - copy.fetchedAt > 2 * MINUTE) {
				copy = { ...copy, fetchedAt: Date.now() };
				requestedAt.push(Date.now());
			}
			return copy;
		});
		const { getByTestId } = await renderBoard();

		const missingAt: number[] = [];
		for (let second = 1; second <= 25 * 60; second++) {
			await advance(1000);
			if (getByTestId("no-trains").textContent !== emptyText) {
				missingAt.push(second);
			}
		}

		expect(missingAt).toEqual([]);
		expect(requestedAt).toHaveLength(3);
	});

	it("does not say that no train runs when slow trains are hidden", async () => {
		answerWith(
			train("1", -50),
			train("2", -40),
			train("3", 20, { duration: 45 }),
		);

		const { getByText, queryByText, trainNumbers } = await renderBoard({
			hideSlowTrains: true,
		});

		expect(trainNumbers()).toEqual([]);
		expect(getByText("Hitaita junia piilotettu: 1")).toBeInTheDocument();
		expect(queryByText(emptyText)).not.toBeInTheDocument();
	});

	it("shows an error with a retry button when the first load fails", async () => {
		failToLoad();
		const { container, getByRole, trainNumbers } = await renderBoard();
		expect(container).toHaveTextContent("Yhteysvirhe");
		expect(trainNumbers()).toEqual([]);

		answerWith(train("1", 10));
		fireEvent.click(getByRole("button", { name: "Yritä uudelleen" }));
		await settle();

		expect(trainNumbers()).toEqual(["1"]);
		expect(container).not.toHaveTextContent("Yhteysvirhe");
	});
});

describe("notices", () => {
	it("shows the route's notices above the rows and a train's own on its row", async () => {
		vi.mocked(fetchActivePassengerMessages).mockResolvedValue([
			notice("route", "Poikkeuksia junaliikenteessä."),
			notice("train", "Juna on täynnä.", 2),
		]);
		answerWith(train("1", 10), train("2", 20));

		const { getByText, openButton, row } = await renderBoard();

		expect(
			getByText("Poikkeuksia junaliikenteessä.").compareDocumentPosition(
				row("1") as HTMLElement,
			) & Node.DOCUMENT_POSITION_FOLLOWING,
		).toBeTruthy();
		expect(openButton("1")).not.toHaveAccessibleName(/tiedotteet/);
		expect(openButton("2")).toHaveAccessibleName(/junan tiedotteet$/);
	});

	it("a notice outside its hours stays away while only hidden slow trains are left", async () => {
		const nightNotice = notice("night", "Asema on suljettu yöllä.");
		if (nightNotice.video) {
			nightNotice.video.deliveryRules = {
				startDateTime: nightNotice.startValidity,
				endDateTime: nightNotice.endValidity,
				startTime: "1:00",
				endTime: "2:00",
				weekDays: [],
				deliveryType: "WHEN",
			};
		}
		vi.mocked(fetchActivePassengerMessages).mockResolvedValue([nightNotice]);
		answerWith(
			train("1", 1),
			train("2", 1),
			train("3", 1),
			train("4", 20, { duration: 45 }),
		);
		const { getByText, queryByText, trainNumbers } = await renderBoard({
			hideSlowTrains: true,
		});

		await advance(4 * MINUTE);

		expect(trainNumbers()).toEqual([]);
		expect(getByText("Hitaita junia piilotettu: 1")).toBeInTheDocument();
		expect(queryByText("Asema on suljettu yöllä.")).not.toBeInTheDocument();
	});

	it("asks for notices only once the trains are there", async () => {
		let answer = () => {};
		vi.mocked(fetchTrains).mockReturnValue(
			new Promise((resolve) => {
				answer = () =>
					resolve({
						trains: [train("1", 10)],
						fetchedAt: Date.now(),
						isFallback: false,
					});
			}),
		);
		await renderBoard();
		expect(fetchActivePassengerMessages).not.toHaveBeenCalled();

		await act(async () => answer());
		await settle();

		expect(fetchActivePassengerMessages).toHaveBeenCalledWith({
			stationCodes: ["HKI", "KE"],
			generalOnly: true,
		});
	});
});
