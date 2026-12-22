import { act, fireEvent, render, within } from "@testing-library/preact";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { __resetAnnouncementArrivalsForTests } from "@/utils/announcementArrivals";
import type { BoardRowModel } from "@/utils/boardRow";
import type { ActiveMessage } from "@/utils/passengerInfo";
import { removeFavorite, setFavorite } from "@/utils/storage";
import { showToast } from "@/utils/toast";
import type { Train } from "../../types";
import {
	areRowPropsEqual,
	BoardRow,
	BoardRowCells,
	boardRowLabel,
	type RouteRowProps,
} from "../BoardRow";
import BoardSkeleton from "../BoardSkeleton";
import FlipText from "../FlipText";

const savedFavorites = vi.hoisted(() => ({
	current: {} as Record<string, object>,
}));

vi.mock("@/utils/storage", () => ({
	initStorage: vi.fn(() => Promise.resolve()),
	getFavoritesSync: vi.fn(() => savedFavorites.current),
	setFavorite: vi.fn(() => Promise.resolve()),
	removeFavorite: vi.fn(() => Promise.resolve()),
	updateFavorite: vi.fn(() => Promise.resolve()),
}));

vi.mock("@/utils/pushAlerts", () => ({
	buildAlertTarget: vi.fn(() => null),
	onFavoriteAdded: vi.fn(() => Promise.resolve()),
	unsubscribeTrainAlerts: vi.fn(() => Promise.resolve()),
}));

vi.mock("@/utils/toast", () => ({
	showToast: vi.fn(),
	TOAST_EVENT: "show-toast",
}));

// The real component, wrapped so a test can count how often a row is drawn
vi.mock("../FlipText", async (importOriginal) => {
	const original = await importOriginal<typeof import("../FlipText")>();
	return { default: vi.fn(original.default) };
});

// 10.59 in Helsinki
const now = new Date("2026-12-22T08:59:00.000Z");
const departure = "2026-12-22T09:10:00.000Z";
const arrival = "2026-12-22T09:35:00.000Z";

const train: Train = {
	operatorUICCode: "10",
	trainCategory: "Commuter",
	trainType: "HL",
	cancelled: false,
	commuterLineID: "K",
	trainNumber: "9501",
	timeTableRows: [
		{
			stationShortCode: "HKI",
			type: "DEPARTURE",
			trainStopping: true,
			commercialStop: true,
			commercialTrack: "4",
			cancelled: false,
			scheduledTime: departure,
		},
		{
			stationShortCode: "TKL",
			type: "ARRIVAL",
			trainStopping: true,
			commercialStop: true,
			commercialTrack: "5",
			cancelled: false,
			scheduledTime: arrival,
		},
	],
};

const row: BoardRowModel = {
	key: `9501-${departure}`,
	line: "K",
	scheduledTime: departure,
	newTime: null,
	unknownDelay: false,
	arrivalTime: arrival,
	finalStop: "KE",
	track: "4",
	arrivalTrack: "5",
	cancelled: false,
	departed: false,
	minutesLeft: 11,
	leavingSoon: false,
	durationMinutes: 34,
	speed: "normal",
};

const late = { newTime: "2026-12-22T09:16:00.000Z" };
const cancelled = { cancelled: true, minutesLeft: null };

const announcement: ActiveMessage = {
	id: "msg-1",
	text: "Ajetaan poikkeuksellisesti vain yhdellä junayksiköllä.",
	trainNumber: 9501,
	trainDepartureDate: "2026-12-22",
	startValidity: "2024-03-20T08:00:00.000Z",
	endValidity: "2099-01-01T00:00:00.000Z",
};

// Starts long after the test run began, so it counts as newly arrived
const arrived: ActiveMessage = {
	...announcement,
	id: "msg-arrived",
	text: "Juna on täynnä.",
	startValidity: "2099-01-01T00:00:00.000Z",
};

const saveFavorite = () => {
	savedFavorites.current = {
		"9501": {
			highlighted: true,
			removeAfter: "2026-12-22T09:20:00.000Z",
			journeyKey: "9501-HKI-TKL",
			track: "4",
		},
	};
};

/** The part of a row that both boards draw. */
const renderCells = (
	changes: Partial<BoardRowModel> = {},
	props: Partial<Parameters<typeof BoardRowCells>[0]> = {},
) =>
	render(
		<BoardRowCells
			row={{ ...row, ...changes }}
			finalStopName="Kerava"
			previousTrack={null}
			isFavorite={false}
			hasMessages={false}
			{...props}
		/>,
	);

const renderRow = (props: Partial<RouteRowProps> = {}) => {
	const allProps: RouteRowProps = {
		row,
		train,
		stationCode: "HKI",
		destinationCode: "TKL",
		finalStopName: "Kerava",
		isOpen: false,
		onToggle: vi.fn(),
		onDepart: vi.fn(),
		onReappear: vi.fn(),
		...props,
	};
	const list = (current: RouteRowProps) => (
		<ol>
			<BoardRow {...current} />
		</ol>
	);
	const view = render(list(allProps));
	const item = view.container.querySelector("li") as HTMLLIElement;
	return {
		...view,
		props: allProps,
		item,
		rowButton: () => view.getByRole("button", { name: /^K-juna, / }),
		badgeButton: () => view.getByLabelText(/suosik/),
		update: (changes: Partial<RouteRowProps>) => {
			Object.assign(allProps, changes);
			view.rerender(list({ ...allProps }));
		},
	};
};

beforeEach(() => {
	localStorage.clear();
	savedFavorites.current = {};
	vi.clearAllMocks();
	vi.useFakeTimers({ now });
});

afterEach(() => {
	vi.useRealTimers();
	__resetAnnouncementArrivalsForTests();
});

describe("BoardRowCells", () => {
	it("shows the final destination, not the reader's stop", () => {
		const { getByText, queryByText } = renderCells();

		expect(getByText("Kerava")).toBeInTheDocument();
		expect(queryByText("Tikkurila")).not.toBeInTheDocument();
	});

	it('shows "Perillä 11.35"', () => {
		const { getByText } = renderCells();

		expect(getByText("Perillä 11.35")).toBeInTheDocument();
	});

	it("leaves the second line out without an arrival, as on a station board", () => {
		const { queryByText } = renderCells({
			arrivalTime: null,
			durationMinutes: null,
		});

		expect(queryByText(/Perillä/)).not.toBeInTheDocument();
		expect(queryByText("34 min")).not.toBeInTheDocument();
	});

	it.each<[BoardRowModel["speed"], string | null]>([
		["fast", "text-board-good"],
		["slow", "text-board-bad"],
		["normal", null],
	])("the travel time of a %s train has the colour %s", (speed, colour) => {
		const { getByText } = renderCells({ speed });

		const colours = ["text-board-good", "text-board-bad"].filter((name) =>
			getByText("34 min").closest(`.${name}`),
		);
		expect(colours).toEqual(colour ? [colour] : []);
	});

	it("late: old time struck through, new time shown", () => {
		const { getByText } = renderCells(late);

		expect(getByText("11.10")).toHaveClass("line-through");
		expect(getByText("11.16").closest(".text-board-warn")).not.toBeNull();
		expect(getByText("11.16").closest(".line-through")).toBeNull();
	});

	it("turning late flips only the changed character of the time", () => {
		const { container, rerender } = renderCells();

		rerender(
			<BoardRowCells
				row={{ ...row, ...late }}
				finalStopName="Kerava"
				previousTrack={null}
				isFavorite={false}
				hasMessages={false}
			/>,
		);

		const flipping = [...container.querySelectorAll(".animate-flip")];
		expect(
			flipping.map((character) => character.getAttribute("data-character")),
		).toEqual(["6"]);
	});

	it('unknown delay shows "Myöhässä"', () => {
		const { getByText } = renderCells({ unknownDelay: true });

		expect(getByText("Myöhässä")).toHaveClass("text-board-warn");
	});

	it('cancelled: "Peruttu", no track, no minutes', () => {
		const { getByText, queryByText } = renderCells(cancelled);

		expect(getByText("Peruttu")).toHaveClass("text-board-bad");
		expect(getByText("Kerava")).toHaveClass("line-through");
		expect(getByText("11.10").closest(".line-through")).not.toBeNull();
		expect(queryByText("4")).not.toBeInTheDocument();
		expect(queryByText("min")).not.toBeInTheDocument();
		expect(queryByText(/Perillä/)).not.toBeInTheDocument();
		expect(queryByText("34 min")).not.toBeInTheDocument();
	});

	it("leaving soon: the minutes sit in a bg-primary chip", () => {
		const { getByText, rerender } = renderCells();
		expect(getByText("11").closest(".bg-primary")).toBeNull();

		rerender(
			<BoardRowCells
				row={{ ...row, minutesLeft: 5, leavingSoon: true }}
				finalStopName="Kerava"
				previousTrack={null}
				isFavorite={false}
				hasMessages={false}
			/>,
		);

		expect(getByText("5").closest(".bg-primary")).toHaveTextContent("min");
	});

	it("leaving soon: the row pulses in step with the rows that already do", () => {
		vi.useFakeTimers({ now: 10_000 });
		try {
			const pulse = (container: Element) =>
				container.querySelector<HTMLElement>(".animate-leaving-soon");
			const soon = { minutesLeft: 5, leavingSoon: true };
			expect(pulse(renderCells().container)).toBeNull();

			const first = pulse(renderCells(soon).container);
			vi.setSystemTime(11_500);
			const second = pulse(renderCells(soon).container);

			// The pulse takes 4 s, so 10 s is 2 s into one and 11.5 s is 3.5 s
			expect(first?.style.animationDelay).toBe("-2000ms");
			expect(second?.style.animationDelay).toBe("-3500ms");
		} finally {
			vi.useRealTimers();
		}
	});

	it("shows the station's Swedish name to Swedish readers", () => {
		localStorage.setItem("lang", "sv");
		const { getByText } = renderCells();

		expect(getByText("Kervo")).toBeInTheDocument();
	});

	it("is hidden from screen readers and holds nothing to focus", () => {
		const { container } = renderCells();

		expect(container.firstElementChild).toHaveAttribute("aria-hidden", "true");
		expect(container.querySelector("button, a")).toBeNull();
	});
});

describe("boardRowLabel", () => {
	it("reads the whole row as one sentence", () => {
		expect(boardRowLabel(row, "Kerava")).toBe(
			"K-juna, Kerava, lähtöaika 11.10, raide 4, lähtee 11 min, perillä 11.35, matka-aika 34 min",
		);
	});

	it.each([
		["fast", "matka-aika 34 min, nopea"],
		["slow", "matka-aika 34 min, hidas"],
	] as const)("says that a train is %s", (speed, expected) => {
		expect(boardRowLabel({ ...row, speed }, "Kerava")).toMatch(
			new RegExp(`, ${expected}$`),
		);
	});

	it("says both the old and the new time of a late train", () => {
		expect(boardRowLabel({ ...row, ...late }, "Kerava")).toBe(
			"K-juna, Kerava, lähtöaika 11.10, myöhässä, 11.16, raide 4, lähtee 11 min, perillä 11.35, matka-aika 34 min",
		);
	});

	it("says that a train is late by an unknown time", () => {
		expect(boardRowLabel({ ...row, unknownDelay: true }, "Kerava")).toContain(
			"lähtöaika 11.10, myöhässä, raide 4",
		);
	});

	it("leaves out what a cancelled row does not show", () => {
		expect(boardRowLabel({ ...row, ...cancelled }, "Kerava")).toBe(
			"K-juna, Kerava, lähtöaika 11.10, peruttu",
		);
	});

	it("adds a track change and announcements when they apply", () => {
		expect(
			boardRowLabel(row, "Kerava", { previousTrack: "1", hasMessages: true }),
		).toBe(
			"K-juna, Kerava, lähtöaika 11.10, raide 4, raide vaihtunut: 1 → 4, lähtee 11 min, perillä 11.35, matka-aika 34 min, junan tiedotteet",
		);
	});

	it("adds nothing without a track change or announcements", () => {
		expect(
			boardRowLabel(row, "Kerava", { previousTrack: null, hasMessages: false }),
		).toBe(boardRowLabel(row, "Kerava"));
	});

	it("leaves the track change out for a cancelled train", () => {
		expect(
			boardRowLabel({ ...row, ...cancelled }, "Kerava", {
				previousTrack: "1",
				hasMessages: true,
			}),
		).toBe("K-juna, Kerava, lähtöaika 11.10, peruttu, junan tiedotteet");
	});

	it("leaves out unknown parts", () => {
		expect(
			boardRowLabel(
				{
					...row,
					track: "",
					minutesLeft: null,
					arrivalTime: null,
					durationMinutes: null,
				},
				"Kerava",
			),
		).toBe("K-juna, Kerava, lähtöaika 11.10");
	});
});

describe("BoardRow", () => {
	it("tells screen readers what the row shows and whether it is open", () => {
		const { container, rowButton, update } = renderRow();
		expect(rowButton()).toHaveAccessibleName(boardRowLabel(row, "Kerava"));
		expect(rowButton()).toHaveAttribute("aria-expanded", "false");

		update({ isOpen: true });

		expect(rowButton()).toHaveAttribute("aria-expanded", "true");
		const detailsId = rowButton().getAttribute("aria-controls") as string;
		expect(container.ownerDocument.getElementById(detailsId)).toHaveTextContent(
			"Saapumisraide 5",
		);
	});

	it("tapping the row asks to open it", () => {
		const { rowButton, props } = renderRow();

		fireEvent.click(rowButton());

		expect(props.onToggle).toHaveBeenCalledExactlyOnceWith(row.key);
		expect(setFavorite).not.toHaveBeenCalled();
	});

	it('track change: chip with the new track, and "1 → 4" when open', () => {
		const { getByText, queryByText, update } = renderRow({
			row: { ...row, track: "1" },
		});
		expect(getByText("1").closest(".bg-board-warn")).toBeNull();

		update({ row, train: { ...train } });
		expect(getByText("4").closest(".bg-board-warn")).not.toBeNull();
		expect(queryByText("Raide vaihtunut: 1 → 4")).not.toBeInTheDocument();

		update({ isOpen: true });
		expect(getByText("Raide vaihtunut: 1 → 4")).toBeInTheDocument();
	});

	it("a closed row tells screen readers about a track change and announcements", () => {
		const { rowButton, update } = renderRow({ row: { ...row, track: "1" } });
		expect(rowButton()).not.toHaveAccessibleName(/vaihtunut|tiedotteet/);

		update({ row, train: { ...train }, messages: [announcement] });

		expect(rowButton()).toHaveAttribute("aria-expanded", "false");
		expect(rowButton()).toHaveAccessibleName(
			/raide vaihtunut: 1 → 4, .*, junan tiedotteet$/,
		);
	});

	it("does not mention a track change on a cancelled train", () => {
		const { queryByText, update } = renderRow({
			row: { ...row, track: "1" },
			isOpen: true,
		});

		update({ row: { ...row, ...cancelled }, train: { ...train } });

		expect(queryByText(/Raide vaihtunut/)).not.toBeInTheDocument();
	});

	it('slow train reads "matka-aika 34 min, hidas" when open', () => {
		const { getByText } = renderRow({
			row: { ...row, speed: "slow" },
			isOpen: true,
		});

		expect(
			getByText("Saapumisraide 5 · matka-aika 34 min, hidas"),
		).toBeInTheDocument();
	});

	it.each<[string, Partial<BoardRowModel>, string | null]>([
		["fast", { speed: "fast" }, "Saapumisraide 5 · matka-aika 34 min, nopea"],
		["normal speed", {}, "Saapumisraide 5 · matka-aika 34 min"],
		[
			"over an hour",
			{ durationMinutes: 65, arrivalTrack: null },
			"matka-aika 1 h 5 min",
		],
		["no travel time", { durationMinutes: null }, "Saapumisraide 5"],
		["cancelled", cancelled, null],
	])("travel details when open: %s", (_name, changes, expected) => {
		const { queryByText } = renderRow({
			row: { ...row, ...changes },
			isOpen: true,
		});

		const details = queryByText(/Saapumisraide|matka-aika/);
		expect(details?.textContent ?? null).toBe(expected);
	});

	it("tapping the badge toggles the favorite and does not open the row", () => {
		const { badgeButton, props } = renderRow();
		expect(badgeButton()).toHaveAccessibleName("Lisää suosikiksi");

		fireEvent.click(badgeButton());

		expect(setFavorite).toHaveBeenCalledExactlyOnceWith(
			"9501",
			expect.objectContaining({ highlighted: true }),
		);
		expect(props.onToggle).not.toHaveBeenCalled();
		expect(badgeButton()).toHaveAccessibleName("Poista suosikeista");
		// The name changes, so a pressed state on top would contradict it
		expect(badgeButton()).not.toHaveAttribute("aria-pressed");
	});

	it("the opened row has a favorite button", () => {
		const { getByText } = renderRow({ isOpen: true });

		fireEvent.click(getByText("Lisää suosikiksi"));

		expect(setFavorite).toHaveBeenCalledOnce();
		expect(getByText("Poista suosikeista")).toBeInTheDocument();
	});

	it("a favorite has the tint, the edge bar and a heart", () => {
		const plain = renderRow();
		expect(plain.queryByTestId("favorite-heart")).not.toBeInTheDocument();
		expect(plain.item.querySelector(".bg-board-fav")).toBeNull();
		plain.unmount();

		saveFavorite();
		const { getByTestId, item } = renderRow();

		expect(getByTestId("favorite-heart")).toBeInTheDocument();
		expect(item.querySelector(".bg-board-fav")).toHaveClass(
			"shadow-[inset_4px_0_0_var(--color-board-fav-bar)]",
		);
	});

	it("swiping toggles the favorite", () => {
		saveFavorite();
		const { rowButton, props } = renderRow();

		fireEvent.touchStart(rowButton(), {
			touches: [{ clientX: 100, clientY: 20 }],
		});
		fireEvent.touchMove(rowButton(), {
			touches: [{ clientX: 170, clientY: 22 }],
		});
		expect(removeFavorite).not.toHaveBeenCalled();
		fireEvent.touchEnd(rowButton());

		expect(removeFavorite).toHaveBeenCalledExactlyOnceWith("9501");
		expect(props.onToggle).not.toHaveBeenCalled();
	});

	it("calls onDepart once when a departed row has faded out", () => {
		const { item, props, update } = renderRow();
		update({ row: { ...row, departed: true, minutesLeft: null } });
		expect(item).toHaveClass("grayscale");
		act(() => {
			vi.advanceTimersByTime(2100);
		});
		expect(item.style.opacity).toBe("0");

		// A child's own transition bubbles up to the row
		fireEvent.transitionEnd(item.firstElementChild as Element, {
			propertyName: "opacity",
		});
		expect(props.onDepart).not.toHaveBeenCalled();

		fireEvent.transitionEnd(item, { propertyName: "opacity" });
		act(() => {
			vi.advanceTimersByTime(5000);
		});
		expect(props.onDepart).toHaveBeenCalledExactlyOnceWith(row.key);
	});

	it("calls onReappear when a departed train turns out not to have left", () => {
		const { item, props, update } = renderRow({
			row: { ...row, departed: true },
		});
		act(() => {
			vi.advanceTimersByTime(2100);
		});
		expect(item.style.opacity).toBe("0");

		update({ row });

		expect(item).not.toHaveClass("grayscale");
		expect(item.style.opacity).not.toBe("0");
		expect(props.onReappear).toHaveBeenCalledExactlyOnceWith(row.key);
	});

	it("the announcement text is only in the open row, its icon always", () => {
		const second = { ...announcement, id: "msg-2", text: "Juna on täynnä." };
		const { getByRole, getByTestId, queryByText, update } = renderRow({
			messages: [announcement, second],
		});
		expect(getByTestId("announcement-icon")).toBeInTheDocument();
		expect(queryByText(announcement.text)).not.toBeInTheDocument();

		update({ isOpen: true });

		expect(getByTestId("announcement-icon")).toBeInTheDocument();
		const list = getByRole("list", { name: "Junan tiedotteet" });
		const items = within(list).getAllByRole("listitem");
		expect(items.map((item) => item.textContent)).toEqual([
			announcement.text,
			second.text,
		]);
	});

	it("has no announcement icon or list without announcements", () => {
		const { queryByRole, queryByTestId } = renderRow({ isOpen: true });

		expect(queryByTestId("announcement-icon")).not.toBeInTheDocument();
		expect(
			queryByRole("list", { name: "Junan tiedotteet" }),
		).not.toBeInTheDocument();
	});

	it("a new announcement pulses the icon", () => {
		const { getByTestId, update } = renderRow({ messages: [announcement] });
		expect(getByTestId("announcement-icon")).not.toHaveClass(
			"animate-announcement-arrive",
		);

		update({ messages: [arrived, announcement] });
		expect(getByTestId("announcement-icon")).toHaveClass(
			"animate-announcement-arrive",
		);

		act(() => {
			vi.advanceTimersByTime(2000);
		});
		expect(getByTestId("announcement-icon")).not.toHaveClass(
			"animate-announcement-arrive",
		);
	});

	it("a favorite's track change shows a toast", () => {
		saveFavorite();
		const { update } = renderRow({ row: { ...row, track: "1" } });
		expect(showToast).not.toHaveBeenCalled();

		update({ row, train: { ...train } });

		expect(showToast).toHaveBeenCalledExactlyOnceWith(
			"Raide muuttunut: K → Raide 4",
			"warning",
			expect.any(Number),
		);
	});

	it("a favorite's new announcement shows a toast", () => {
		saveFavorite();
		const { update } = renderRow({ messages: [announcement] });
		expect(showToast).not.toHaveBeenCalled();

		update({ messages: [arrived, announcement] });

		expect(showToast).toHaveBeenCalledExactlyOnceWith(
			"Uusi tiedote: K 11.10 – Juna on täynnä.",
			"warning",
			expect.any(Number),
		);
	});

	it("redraws when the language changes", () => {
		const { container, getByText } = renderRow();
		expect(getByText("Kerava")).toBeInTheDocument();

		localStorage.setItem("lang", "sv");
		fireEvent(window, new Event("languagechange"));

		expect(getByText("Kervo")).toBeInTheDocument();
		expect(getByText("Framme 11.35")).toBeInTheDocument();
		// A new language is not a change to the train
		expect(container.querySelector(".animate-flip")).toBeNull();
	});

	it("the sr-only status region is always there", () => {
		const { getByRole, update } = renderRow();
		const region = getByRole("status");
		// Present and empty before anything happens, so screen readers notice
		// when text is added to it
		expect(region).toHaveClass("sr-only");
		expect(region).toHaveTextContent(/^$/);

		update({ messages: [announcement] });

		expect(getByRole("status")).toBe(region);
		expect(region).toHaveTextContent(
			`Junan tiedotteet, K 11.10: ${announcement.text}`,
		);
	});

	it.each<[string, Partial<BoardRowModel>, string]>([
		["late with a known time", late, "K 11.10: Myöhässä, 11.16"],
		["late by an unknown time", { unknownDelay: true }, "K 11.10: Myöhässä"],
		["cancelled", cancelled, "K 11.10: Peruttu"],
		[
			"cancelled after being late",
			{ ...late, unknownDelay: true, ...cancelled },
			"K 11.10: Peruttu",
		],
	])(
		"the status region names a train that turns %s",
		(_name, changes, expected) => {
			const { getByRole, update } = renderRow();
			const region = getByRole("status");
			expect(region.textContent).toBe("");

			update({ row: { ...row, ...changes } });

			expect(getByRole("status")).toBe(region);
			expect(region.textContent).toBe(expected);
		},
	);

	it("the status region stays silent for a train on time, also when it leaves soon", () => {
		const { getByRole, update } = renderRow();

		update({ row: { ...row, minutesLeft: 5, leavingSoon: true } });

		expect(getByRole("status").textContent).toBe("");
	});

	it("renders once when only now changed", () => {
		const { update } = renderRow({ messages: [announcement] });
		const drawn = vi.mocked(FlipText).mock.calls.length;
		expect(drawn).toBeGreaterThan(0);

		update({ row: { ...row }, messages: [{ ...announcement }] });

		expect(FlipText).toHaveBeenCalledTimes(drawn);
	});
});

describe("areRowPropsEqual", () => {
	const base = { row, train, messages: [announcement] } as RouteRowProps;

	it.each<[string, Partial<RouteRowProps>]>([
		["the row", { row: { ...row, minutesLeft: 10 } }],
		["the train", { train: { ...train } }],
		[
			"an announcement's text",
			{ messages: [{ ...announcement, text: "Uusi" }] },
		],
		["an announcement's id", { messages: [{ ...announcement, id: "msg-2" }] }],
		["the number of announcements", { messages: undefined }],
		["whether it is open", { isOpen: true }],
	])("is false when %s changed", (_name, changes) => {
		expect(areRowPropsEqual(base, { ...base, ...changes })).toBe(false);
		expect(areRowPropsEqual({ ...base, ...changes }, base)).toBe(false);
	});
});

describe("BoardSkeleton", () => {
	it("announces loading and hides its nine placeholder rows", () => {
		const { getByRole } = render(<BoardSkeleton />);

		const status = getByRole("status");
		expect(status).toHaveAttribute("aria-busy", "true");
		expect(status.children).toHaveLength(9);
		for (const placeholder of status.children) {
			expect(placeholder).toHaveAttribute("aria-hidden", "true");
		}
	});
});
