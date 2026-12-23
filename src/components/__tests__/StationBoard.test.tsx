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
	fetchStationDepartures,
	getSavedDepartures,
} from "@/utils/api";
import type { PassengerInformationMessage } from "@/utils/passengerInfo";
import { TOAST_EVENT } from "@/utils/toast";
import type { Station, TimeTableRow, Train } from "../../types";
import FlipText from "../FlipText";
import StationBoard from "../StationBoard";

vi.mock("@/utils/api", () => ({
	fetchStationDepartures: vi.fn(),
	fetchActivePassengerMessages: vi.fn(),
	fetchAllStationNames: vi.fn(),
	getSavedDepartures: vi.fn(() => null),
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
	station("PSL", "Pasila"),
	station("LEN", "Lentoasema"),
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

/** A train that leaves `minutes` after the start and calls at `stops`. */
const train = (
	trainNumber: string,
	line: string,
	minutes: number,
	stops: string[],
	departure: Partial<TimeTableRow> = {},
	from = "HKI",
): Train => ({
	operatorUICCode: "10",
	trainCategory: "Commuter",
	trainType: "HL",
	cancelled: false,
	commuterLineID: line,
	trainNumber,
	timeTableRows: [
		stop(from, "DEPARTURE", minutes, departure),
		...stops.map((code, index) =>
			stop(code, "ARRIVAL", minutes + 10 * (index + 1)),
		),
	],
});

const kTrain = (minutes: number, departure: Partial<TimeTableRow> = {}) =>
	train("8000", "K", minutes, ["PSL", "KE"], departure);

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

const answer = (trains: Train[], isFull = false) => ({
	trains,
	fetchedAt: Date.now(),
	isFallback: false,
	isFull,
});

const answerWith = (trains: Train[], isFull = false) =>
	vi
		.mocked(fetchStationDepartures)
		.mockImplementation(async () => answer([...trains], isFull));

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

const onSelectDestination = vi.fn();

const renderBoard = async (
	props: Partial<Parameters<typeof StationBoard>[0]> = {},
) => {
	const board = (changes = {}) => (
		<StationBoard
			stationCode="HKI"
			stations={stations}
			onSelectDestination={onSelectDestination}
			{...props}
			{...changes}
		/>
	);
	const view = render(board());
	await settle();
	return {
		...view,
		update: async (changes: Partial<Parameters<typeof StationBoard>[0]>) => {
			view.rerender(board(changes));
			await settle();
		},
	};
};

const rows = () => screen.queryAllByRole("listitem");
const links = () => screen.queryAllByRole("link");
const linkNames = () => links().map((link) => link.textContent);
const showMore = () => screen.queryByRole("button", { name: "Näytä lisää" });

beforeEach(() => {
	vi.useFakeTimers({ now: start });
	vi.spyOn(console, "log").mockImplementation(() => {});
	localStorage.clear();
	vi.clearAllMocks();
	answerWith([kTrain(10)]);
	vi.mocked(fetchActivePassengerMessages).mockResolvedValue([]);
	vi.mocked(fetchAllStationNames).mockResolvedValue(new Map());
});

afterEach(async () => {
	cleanup();
	await setVisibility("visible");
	vi.useRealTimers();
	vi.restoreAllMocks();
});

describe("rows", () => {
	it("lists every departure with its final destination", async () => {
		answerWith([
			kTrain(5),
			train("9000", "R", 12, ["PSL", "KE", "RI"]),
			train("9100", "K", 40, ["PSL"]),
		]);

		await renderBoard();

		expect(linkNames()).toEqual([
			"K-juna, Kerava, lähtöaika 10.46, raide 1, lähtee 5 min",
			"R-juna, Riihimäki, lähtöaika 10.53, raide 1, lähtee 12 min",
			"K-juna, Pasila, lähtöaika 11.21, raide 1",
		]);
	});

	it('a ring line train at Helsinki reads "Lentoasema" and links to /hki/len/', async () => {
		answerWith([train("8600", "P", 5, ["PSL", "LEN", "PSL", "HKI"])]);

		await renderBoard();

		expect(rows()[0]).toHaveTextContent("Lentoasema");
		expect(links()[0]).toHaveAttribute("href", "/hki/len/");
	});

	it("shows a ring line train at Pasila once per departure", async () => {
		answerWith([
			train("8600", "P", 5, ["LEN", "PSL", "HKI"], {}, "PSL"),
			train("8600", "P", 55, ["HKI"], {}, "PSL"),
		]);

		await renderBoard({ stationCode: "PSL" });

		expect(links().map((link) => link.getAttribute("href"))).toEqual([
			"/psl/len/",
			"/psl/hki/",
		]);
	});

	it("an unknown final stop is not a link", async () => {
		vi.mocked(fetchAllStationNames).mockResolvedValue(
			new Map([["TPE", "Tampere"]]),
		);
		answerWith([train("9000", "R", 5, ["PSL", "TPE"])]);

		await renderBoard();

		expect(links()).toEqual([]);
		// A screen reader still gets the row as one sentence
		expect(
			within(rows()[0]).getByText(
				"R-juna, Tampere, lähtöaika 10.46, raide 1, lähtee 5 min",
			),
		).toBeInTheDocument();
	});

	it("a train that ends where it started is not a link", async () => {
		answerWith([train("8600", "P", 5, ["PSL", "HKI"])]);

		await renderBoard();

		expect(rows()).toHaveLength(1);
		expect(links()).toEqual([]);
	});

	it("a train stays until its departure is reported", async () => {
		const later = train("9000", "R", 12, ["RI"]);
		answerWith([kTrain(0.1), later]);
		await renderBoard();

		await advance(MINUTE);
		expect(linkNames()[0]).toMatch(/^K-juna.*lähtee 0 min/);

		answerWith([kTrain(0.1, { actualTime: at(0.8) }), later]);
		await advance(31_000);
		expect(linkNames()).toEqual([expect.stringMatching(/^R-juna/)]);
	});

	it("a train goes after 2 minutes when no report comes", async () => {
		answerWith([kTrain(0.1), train("9000", "R", 12, ["RI"])]);
		await renderBoard();
		expect(rows()).toHaveLength(2);
		vi.mocked(fetchStationDepartures).mockReturnValue(new Promise(() => {}));

		await advance(2 * MINUTE + 9000);

		expect(linkNames()).toEqual([expect.stringMatching(/^R-juna/)]);
	});

	it("a clock tick that changes nothing in a row does not redraw it", async () => {
		answerWith([kTrain(10.5)]);
		vi.mocked(fetchActivePassengerMessages).mockResolvedValue([
			notice("msg-1", "Juna on täynnä.", 8000),
		]);
		await renderBoard();
		expect(screen.getByTestId("announcement-icon")).toBeInTheDocument();
		const drawn = vi.mocked(FlipText).mock.calls.length;
		expect(drawn).toBeGreaterThan(0);

		await advance(5000);
		expect(FlipText).toHaveBeenCalledTimes(drawn);

		// 10 → 9 minutes left
		await advance(MINUTE);
		expect(vi.mocked(FlipText).mock.calls.length).toBeGreaterThan(drawn);
	});

	it("marks a track change, also one first seen on the route board", async () => {
		localStorage.setItem(
			"trackMemory",
			JSON.stringify({
				[`8000-HKI-${at(10)}`]: { track: "4", timestamp: Date.now() },
			}),
		);

		await renderBoard();

		expect(linkNames()[0]).toContain("raide vaihtunut: 4 → 1");
	});
});

describe("choosing a train", () => {
	/** Clicks, and tells whether the browser was kept from following the link. */
	const click = (link: HTMLElement, init: MouseEventInit = {}) => {
		let isPrevented = false;
		const check = (event: Event) => {
			isPrevented = event.defaultPrevented;
			// jsdom can't load pages
			event.preventDefault();
		};
		window.addEventListener("click", check, { once: true });
		fireEvent.click(link, init);
		return isPrevented;
	};

	it("a tap selects the destination without a page load", async () => {
		await renderBoard();

		expect(click(links()[0])).toBe(true);

		expect(onSelectDestination).toHaveBeenCalledExactlyOnceWith("KE");
	});

	it.each([
		["Cmd", { metaKey: true }],
		["Ctrl", { ctrlKey: true }],
		["Shift", { shiftKey: true }],
		["the middle button", { button: 1 }],
	])("a click with %s is left to the browser", async (_, init) => {
		await renderBoard();

		expect(click(links()[0], init)).toBe(false);

		expect(onSelectDestination).not.toHaveBeenCalled();
	});
});

describe("refreshing", () => {
	it("polls every 30 seconds, also when a train leaves in 2 minutes", async () => {
		const askedAt: number[] = [];
		vi.mocked(fetchStationDepartures).mockImplementation(async () => {
			askedAt.push(Date.now());
			return answer([kTrain(2)]);
		});
		await renderBoard();

		await advance(3 * MINUTE);

		// The first wait only lines the polls up with the clock
		const waits = askedAt.slice(2).map((time, i) => time - askedAt[i + 1]);
		expect(waits.length).toBeGreaterThan(2);
		expect(new Set(waits)).toEqual(new Set([30_000]));
	});

	it("tapping the column labels asks at once", async () => {
		await renderBoard();

		fireEvent.click(
			screen.getByRole("button", { name: "Päivitä napauttamalla" }),
		);
		await settle();

		expect(fetchStationDepartures).toHaveBeenCalledTimes(2);
	});
});

describe("show more", () => {
	const many = (count: number) =>
		Array.from({ length: count }, (_, index) =>
			train(String(index), "K", 5 + index, ["KE"]),
		);

	it("show more asks for 60", async () => {
		answerWith(many(30), true);
		await renderBoard();
		expect(fetchStationDepartures).toHaveBeenLastCalledWith("HKI", 30);

		answerWith(many(45));
		fireEvent.click(showMore() as HTMLElement);
		await settle();

		expect(fetchStationDepartures).toHaveBeenLastCalledWith("HKI", 60);
		expect(rows()).toHaveLength(45);
		// The answer was not full, so there is no more to show
		expect(showMore()).not.toBeInTheDocument();
	});

	it("keeps the shown rows while more are loading", async () => {
		answerWith(many(30), true);
		await renderBoard();
		const shown = rows();

		vi.mocked(fetchStationDepartures).mockReturnValue(new Promise(() => {}));
		fireEvent.click(showMore() as HTMLElement);
		await settle();

		expect(rows()).toEqual(shown);
	});

	it("shows the saved list at once when the board opens again, and asks for as many", async () => {
		vi.mocked(getSavedDepartures).mockReturnValueOnce({
			...answer(many(45), true),
			isFallback: true,
			limit: 60,
		});
		vi.mocked(fetchStationDepartures).mockReturnValue(new Promise(() => {}));

		await renderBoard();

		expect(getSavedDepartures).toHaveBeenCalledWith("HKI");
		expect(rows()).toHaveLength(45);
		expect(fetchStationDepartures).toHaveBeenCalledExactlyOnceWith("HKI", 60);
	});

	describe("one step at a time", () => {
		/** The limits of the requests so far. */
		const askedLimits = () =>
			vi.mocked(fetchStationDepartures).mock.calls.map(([, limit]) => limit);
		const tap = () => fireEvent.click(showMore() as HTMLElement);
		const openRequest = () => {
			let resolve = (_: ReturnType<typeof answer>) => {};
			vi.mocked(fetchStationDepartures).mockReturnValueOnce(
				new Promise((done) => {
					resolve = done;
				}),
			);
			return (trains: Train[]) =>
				act(async () => resolve(answer(trains, true)));
		};

		beforeEach(async () => {
			answerWith(many(30), true);
			await renderBoard();
		});

		it("several taps while more are loading send one request", async () => {
			const respond = openRequest();
			const button = showMore() as HTMLElement;
			button.focus();

			tap();
			tap();
			await settle();
			const vibrate = vi.fn();
			Object.defineProperty(navigator, "vibrate", {
				configurable: true,
				value: vibrate,
			});
			tap();
			await settle();
			Reflect.deleteProperty(navigator, "vibrate");

			expect(askedLimits()).toEqual([30, 60]);
			expect(vibrate).not.toHaveBeenCalled();
			expect(showMore()).toBe(button);
			expect(button).toHaveAttribute("aria-disabled", "true");
			// A disabled button would lose the focus
			expect(button).not.toHaveAttribute("disabled");
			expect(button).toHaveFocus();

			await respond(many(60));
			expect(showMore()).toBe(button);
			expect(button).not.toHaveAttribute("aria-disabled", "true");

			tap();
			await settle();
			expect(askedLimits()).toEqual([30, 60, 90]);
		});

		it.each([
			[
				"a failed request",
				async () => {
					throw new Error("Failed to fetch");
				},
			],
			[
				"a saved copy",
				async () => ({ ...answer(many(30), true), isFallback: true }),
			],
		])("asks for the same number again after %s", async (_, fail) => {
			vi.spyOn(console, "error").mockImplementation(() => {});
			vi.mocked(fetchStationDepartures).mockImplementation(fail);

			for (let i = 0; i < 4; i++) {
				tap();
				await settle();
			}

			expect(askedLimits()).toEqual([30, 60, 60, 60, 60]);
			expect(rows()).toHaveLength(30);
			expect(showMore()).not.toHaveAttribute("aria-disabled", "true");

			answerWith(many(60), true);
			tap();
			await settle();
			expect(rows()).toHaveLength(60);

			tap();
			await settle();
			expect(askedLimits().slice(5)).toEqual([60, 90]);
		});

		it("says so once when more trains can't be loaded", async () => {
			vi.spyOn(console, "error").mockImplementation(() => {});
			const onToast = vi.fn();
			window.addEventListener(TOAST_EVENT, onToast);
			vi.mocked(fetchStationDepartures).mockRejectedValue(
				new Error("Failed to fetch"),
			);

			tap();
			await settle();

			expect(onToast).toHaveBeenCalledOnce();
			expect(onToast.mock.calls[0][0].detail).toMatchObject({
				message: "Päivitys ei onnistunut. Yritä hetken päästä uudelleen.",
				type: "warning",
			});

			// The reader has not asked for the refreshes that follow
			await advance(2 * MINUTE);
			expect(askedLimits().length).toBeGreaterThan(3);
			expect(onToast).toHaveBeenCalledOnce();

			tap();
			await settle();
			expect(onToast).toHaveBeenCalledTimes(2);
			window.removeEventListener(TOAST_EVENT, onToast);
		});

		it("says nothing when more trains load", async () => {
			const onToast = vi.fn();
			window.addEventListener(TOAST_EVENT, onToast);
			answerWith(many(60), true);

			tap();
			await settle();
			window.removeEventListener(TOAST_EVENT, onToast);

			expect(rows()).toHaveLength(60);
			expect(onToast).not.toHaveBeenCalled();
		});

		it("a failed refresh does not hold back the next step", async () => {
			vi.spyOn(console, "error").mockImplementation(() => {});
			vi.mocked(fetchStationDepartures).mockRejectedValueOnce(
				new Error("Failed to fetch"),
			);
			await advance(30_000);
			expect(askedLimits()).toEqual([30, 30]);

			tap();
			await settle();

			expect(askedLimits()).toEqual([30, 30, 60]);
		});

		it("a late answer to a smaller request does not end the loading", async () => {
			const respondToRefresh = openRequest();
			await advance(30_000);
			// An ordinary refresh does not keep the button from working
			expect(showMore()).not.toHaveAttribute("aria-disabled", "true");
			openRequest();
			tap();
			await settle();

			await respondToRefresh(many(30));

			expect(askedLimits()).toEqual([30, 30, 60]);
			expect(showMore()).toHaveAttribute("aria-disabled", "true");
		});
	});

	it("is not offered when the answer was not full", async () => {
		await renderBoard();

		expect(showMore()).not.toBeInTheDocument();
	});
});

describe("notices", () => {
	it("shows the station's notices above the rows and a train's own on its row", async () => {
		vi.mocked(fetchActivePassengerMessages).mockResolvedValue([
			notice("station", "Poikkeuksia junaliikenteessä."),
			notice("train", "Juna on täynnä.", 9000),
		]);
		answerWith([kTrain(10), train("9000", "R", 12, ["RI"])]);

		await renderBoard();

		expect(
			screen
				.getByText("Poikkeuksia junaliikenteessä.")
				.compareDocumentPosition(rows()[0]) & Node.DOCUMENT_POSITION_FOLLOWING,
		).toBeTruthy();
		expect(linkNames()).toEqual([
			expect.not.stringContaining("tiedotteet"),
			expect.stringMatching(/junan tiedotteet$/),
		]);
		expect(fetchActivePassengerMessages).toHaveBeenCalledWith({
			stationCodes: ["HKI"],
			generalOnly: true,
		});
	});
});

describe("without trains", () => {
	const emptyText = "Asemalta ei lähde lähijunia seuraavan 24 tunnin aikana.";

	it("shows the empty text when no train leaves the station", async () => {
		let resolve = (_: ReturnType<typeof answer>) => {};
		vi.mocked(fetchStationDepartures).mockReturnValue(
			new Promise((done) => {
				resolve = done;
			}),
		);
		await renderBoard();
		const region = screen.getByTestId("no-trains");
		expect(region).toHaveAttribute("role", "status");
		expect(region).toHaveTextContent(/^$/);

		await act(async () => resolve(answer([])));
		await settle();

		expect(screen.getByText(emptyText)).toBe(region);
	});

	it("shows placeholder rows when the app returns after every train has left", async () => {
		answerWith([kTrain(1), train("9000", "R", 12, ["RI"])], true);
		const { container } = await renderBoard();
		const placeholder = () => container.querySelector('[aria-busy="true"]');
		expect(showMore()).toBeInTheDocument();
		await setVisibility("hidden");

		vi.setSystemTime(at(40));
		let resolve = (_: ReturnType<typeof answer>) => {};
		vi.mocked(fetchStationDepartures).mockReturnValue(
			new Promise((done) => {
				resolve = done;
			}),
		);
		await setVisibility("visible");
		await settle();

		expect(rows()).toEqual([]);
		expect(screen.queryByText(emptyText)).not.toBeInTheDocument();
		expect(screen.getByTestId("old-data")).toBeEmptyDOMElement();
		expect(placeholder()).toBeInTheDocument();
		expect(showMore()).not.toBeInTheDocument();

		await act(async () => resolve(answer([kTrain(50)], true)));
		await settle();
		expect(rows()).toHaveLength(1);
		expect(placeholder()).not.toBeInTheDocument();
		expect(showMore()).toBeInTheDocument();
	});

	it("does not say so when the shown data is old", async () => {
		answerWith([kTrain(1)]);
		await renderBoard();

		vi.spyOn(console, "error").mockImplementation(() => {});
		vi.mocked(fetchStationDepartures).mockRejectedValue(
			new Error("Failed to fetch"),
		);
		await advance(4 * MINUTE);

		expect(rows()).toEqual([]);
		expect(
			screen.getByText("Päivitys ei onnistu. Tiedot klo 10.41."),
		).toBeInTheDocument();
		expect(screen.queryByText(emptyText)).not.toBeInTheDocument();
	});
});
