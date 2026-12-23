/** @format */

import { fireEvent, render, screen, waitFor } from "@testing-library/preact";
import { useState } from "preact/hooks";
import {
	afterEach,
	beforeEach,
	describe,
	expect,
	it,
	type Mock,
	vi,
} from "vitest";
import type { Station, TimeTableRow } from "../../types";
import {
	fetchStationDepartures,
	fetchTrains,
	fetchTrainsLeavingFromStation,
} from "../../utils/api";
import { fetchRouteInfo } from "../../utils/routeInfo";
import type { Props } from "../StationManager";
import StationManager from "../StationManager";

// Mock translations
vi.mock("../../utils/translations", () => ({
	t: (key: string) => {
		const translations: Record<string, string> = {
			from: "Mistä",
			to: "Mihin",
			h1title: "Lähijunien aikataulut reaaliaikaisesti",
			hint: "Valitse ensin lähtöasema",
			closeHint: "Sulje vihje",
			locate: "Paikanna",
			swapDirection: "Vaihda suuntaa",
			loading: "Ladataan...",
			placeholder: "placeholder",
			locationUnsupported: "Selaimesi ei tue paikannusta",
			locationOutsideFinland: "Paikannus toimii vain Suomessa",
			locationBlocked: "Paikannus on estetty. Salli se selaimen asetuksista.",
		};
		return translations[key] || key;
	},
	tf: (key: string) => key,
}));

// Mock useLanguageChange hook
vi.mock("../hooks/useLanguageChange", () => ({
	useLanguageChange: vi.fn(),
}));

// Mock fetchTrainsLeavingFromStation
vi.mock("../../utils/api", () => ({
	fetchTrainsLeavingFromStation: vi.fn(),
	fetchTrains: vi.fn(async () => ({
		trains: [],
		fetchedAt: Date.now(),
		isFallback: false,
	})),
	fetchStationDepartures: vi.fn(),
	fetchActivePassengerMessages: vi.fn(async () => []),
	fetchAllStationNames: vi.fn(async () => new Map()),
	getSavedTrains: vi.fn(() => null),
	getSavedDepartures: vi.fn(() => null),
}));

vi.mock("../../utils/routeInfo", () => ({
	fetchRouteInfo: vi.fn(),
}));

// Mock localStorage
const localStorageMock = (() => {
	let store: Record<string, string> = {};
	return {
		getItem: vi.fn((key: string) => store[key] || null),
		setItem: vi.fn((key: string, value: string) => {
			store[key] = value;
		}),
		removeItem: vi.fn((key: string) => {
			delete store[key];
		}),
		clear: () => {
			store = {};
		},
	};
})();

Object.defineProperty(window, "localStorage", { value: localStorageMock });

describe("StationManager", () => {
	const mockStations: Station[] = [
		{
			name: "Helsinki",
			shortCode: "HKI",
			location: {
				latitude: 60.1699,
				longitude: 24.9384,
			},
		},
		{
			name: "Tampere",
			shortCode: "TPE",
			location: {
				latitude: 61.4978,
				longitude: 23.7609,
			},
		},
		{
			name: "Turku",
			shortCode: "TKU",
			location: {
				latitude: 60.4518,
				longitude: 22.2666,
			},
		},
	];

	const mockDestinations: Station[] = [
		{
			name: "Tampere",
			shortCode: "TPE",
			location: {
				latitude: 61.4978,
				longitude: 23.7609,
			},
		},
	];

	const stop = (
		stationShortCode: string,
		type: TimeTableRow["type"],
		minutes: number,
	): TimeTableRow => ({
		stationShortCode,
		type,
		trainStopping: true,
		commercialStop: true,
		commercialTrack: "1",
		cancelled: false,
		scheduledTime: new Date(Date.now() + minutes * 60_000).toISOString(),
	});

	beforeEach(() => {
		window.scrollTo = vi.fn();
		localStorageMock.clear();
		vi.clearAllMocks();
		// One train to Tampere from every station
		vi.mocked(fetchStationDepartures).mockImplementation(
			async (stationCode) => ({
				trains: [
					{
						trainNumber: "9000",
						commuterLineID: "R",
						operatorUICCode: "10",
						trainCategory: "Commuter",
						trainType: "HL",
						cancelled: false,
						timeTableRows: [
							stop(stationCode, "DEPARTURE", 10),
							stop("TPE", "ARRIVAL", 100),
						],
					},
				],
				fetchedAt: Date.now(),
				isFallback: false,
				isFull: false,
			}),
		);
		(
			fetchTrainsLeavingFromStation as Mock<
				typeof fetchTrainsLeavingFromStation
			>
		).mockResolvedValue(mockDestinations);
		(fetchRouteInfo as Mock<typeof fetchRouteInfo>).mockResolvedValue(null);
	});

	describe("restoring the last route", () => {
		// The heading is what gives the restored state away: a stored destination
		// equal to the origin produced "Helsinki -> Helsinki" and a URL of
		// /hki/hki/, a page that is never generated.
		const heading = (container: ParentNode) =>
			container.querySelector("h1")?.textContent;

		it("ignores a stored destination when the URL names a station", async () => {
			localStorageMock.setItem("selectedDestination", "HKI");

			const { container } = render(
				<StationManager stations={mockStations} initialFromStation="HKI" />,
			);

			await waitFor(() => expect(heading(container)).toBeTruthy());
			expect(heading(container)).toBe("h1DeparturesFrom Helsinki");
		});

		it("drops a stored destination that equals the stored origin", async () => {
			localStorageMock.setItem("selectedOrigin", "HKI");
			localStorageMock.setItem("selectedDestination", "HKI");

			const { container } = render(<StationManager stations={mockStations} />);

			await waitFor(() => expect(heading(container)).toBeTruthy());
			expect(heading(container)).toBe("h1DeparturesFrom Helsinki");
		});

		it("drops it in the installed app as well", async () => {
			localStorageMock.setItem("selectedOrigin", "HKI");
			localStorageMock.setItem("selectedDestination", "HKI");
			window.history.replaceState({}, "", "/?source=pwa");

			const { container } = render(<StationManager stations={mockStations} />);

			await waitFor(() => expect(heading(container)).toBeTruthy());
			expect(heading(container)).toBe("h1DeparturesFrom Helsinki");
			expect(window.location.pathname).toBe("/hki/");
			window.history.replaceState({}, "", "/");
		});

		it("still restores a different stored route with no URL route", async () => {
			localStorageMock.setItem("selectedOrigin", "HKI");
			localStorageMock.setItem("selectedDestination", "TPE");

			const { container } = render(<StationManager stations={mockStations} />);

			await waitFor(() =>
				expect(heading(container)).toBe("h1Trains Helsinki → Tampere"),
			);
		});
	});

	describe("board header", () => {
		const renderRoute = (stations = mockStations) =>
			render(
				<StationManager
					stations={stations}
					initialFromStation="HKI"
					initialToStation="TPE"
				/>,
			);
		const pickerButton = () =>
			screen.getByRole("button", { name: /^selectStations/ });

		it("the header button opens and closes the picker", () => {
			const { container } = renderRoute();
			const picker = container.querySelector(".collapse");

			expect(pickerButton()).toHaveAttribute("aria-expanded", "false");
			expect(picker).toHaveClass("collapse-close");

			fireEvent.click(pickerButton());
			expect(pickerButton()).toHaveAttribute("aria-expanded", "true");
			expect(picker).toHaveClass("collapse-open");

			fireEvent.click(pickerButton());
			expect(pickerButton()).toHaveAttribute("aria-expanded", "false");
			expect(picker).toHaveClass("collapse-close");
		});

		it("the picker closes when a destination is chosen", async () => {
			const { container } = render(
				<StationManager stations={mockStations} initialFromStation="HKI" />,
			);
			fireEvent.click(pickerButton());
			expect(pickerButton()).toHaveAttribute("aria-expanded", "true");
			const toInput = screen
				.getByText("Mihin")
				.nextElementSibling?.querySelector("input") as HTMLInputElement;

			fireEvent.click(toInput);
			fireEvent.click(await screen.findByText("Tampere (TPE)"));

			await waitFor(() =>
				expect(pickerButton()).toHaveAttribute("aria-expanded", "false"),
			);
			expect(container.querySelector(".collapse")).toHaveClass(
				"collapse-close",
			);
		});

		it("does not offer the departure station when the destinations fail to load", async () => {
			vi.spyOn(console, "error").mockImplementation(() => {});
			vi.mocked(fetchTrainsLeavingFromStation).mockRejectedValue(
				new Error("no signal"),
			);
			render(
				<StationManager stations={mockStations} initialFromStation="HKI" />,
			);
			fireEvent.click(pickerButton());
			const toInput = screen
				.getByText("Mihin")
				.nextElementSibling?.querySelector("input") as HTMLInputElement;

			fireEvent.click(toInput);

			expect(await screen.findByText("Turku (TKU)")).toBeInTheDocument();
			expect(screen.queryByText("Helsinki (HKI)")).not.toBeInTheDocument();
		});

		it("a station without a name shows its code", () => {
			const { container } = renderRoute(
				mockStations.map((station) =>
					station.shortCode === "TPE" ? { ...station, name: "" } : station,
				),
			);

			expect(container.querySelector("h1")?.textContent).toBe(
				"h1Trains Helsinki → TPE",
			);
		});

		it("tapping the column labels refreshes the board", async () => {
			renderRoute();
			await waitFor(() => expect(fetchTrains).toHaveBeenCalledTimes(1));
			expect(fetchTrains).toHaveBeenLastCalledWith("HKI", "TPE", {
				skipFreshCopy: false,
			});
			// The next refresh waits until the first answer has arrived
			await screen.findByText("noTrainsInWindow");

			fireEvent.click(screen.getByRole("button", { name: /tapToRefresh/ }));

			await waitFor(() => expect(fetchTrains).toHaveBeenCalledTimes(2));
			expect(fetchTrains).toHaveBeenLastCalledWith("HKI", "TPE", {
				skipFreshCopy: true,
			});
		});

		it("reads in the order heading, picker, trains, route info", () => {
			const { container } = render(
				<StationManager
					stations={mockStations}
					initialFromStation="HKI"
					initialToStation="TPE"
					routeInfo={{
						route: {
							trainsPerDay: 40,
							firstDeparture: "05.00",
							lastDeparture: "23.00",
							medianDuration: 90,
							lines: ["R"],
							lineDurations: { R: 90 },
							daytimeGap: null,
						},
						station: null,
						lines: ["R"],
						hasReverse: false,
						place: null,
						ticket: null,
					}}
				/>,
			);
			const parts = [
				screen.getByRole("heading", { level: 1 }),
				container.querySelector("#station-selector"),
				screen.getByRole("heading", { name: "departingTrains" }),
				screen.getByRole("button", { name: /routeInfo/ }),
			];

			const inPageOrder = [
				...container.querySelectorAll("h1, h2, button, #station-selector"),
			].filter((element) => parts.includes(element as HTMLElement));
			expect(inPageOrder).toEqual(parts);
		});

		it("shows no swap button on a station board, which can be refreshed too", async () => {
			render(
				<StationManager stations={mockStations} initialFromStation="HKI" />,
			);
			expect(
				screen.queryByRole("button", { name: "Vaihda suuntaa" }),
			).not.toBeInTheDocument();
			await screen.findByRole("link", { name: /Tampere/ });

			fireEvent.click(screen.getByRole("button", { name: /tapToRefresh/ }));

			await waitFor(() =>
				expect(fetchStationDepartures).toHaveBeenCalledTimes(2),
			);
		});

		it("shows nothing to refresh and no swap button without a station", () => {
			render(<StationManager stations={mockStations} />);

			expect(
				screen.queryByRole("button", { name: /tapToRefresh/ }),
			).not.toBeInTheDocument();
			expect(
				screen.queryByRole("button", { name: "Vaihda suuntaa" }),
			).not.toBeInTheDocument();
		});

		it("the only swap button swaps the stations", async () => {
			const { container } = renderRoute();

			// Fails if there is more than one
			fireEvent.click(screen.getByRole("button", { name: "Vaihda suuntaa" }));

			await waitFor(() =>
				expect(container.querySelector("h1")?.textContent).toBe(
					"h1Trains Tampere → Helsinki",
				),
			);
		});

		describe("scrolled down the page", () => {
			// jsdom has no layout. On a phone the bar is 68 px down the page and
			// 52 px high, sticks to the top, and has the picker right under it.
			const scrollPage = (scrollY: number, pickerHeight = 0, barTop = 0) =>
				vi
					.spyOn(Element.prototype, "getBoundingClientRect")
					.mockImplementation(function (this: Element) {
						if (this.matches(".collapse")) {
							return new DOMRect(0, 120 - scrollY, 390, pickerHeight);
						}
						const isBar =
							this.querySelector("h1") && !this.querySelector(".collapse");
						return isBar
							? new DOMRect(0, Math.max(68 - scrollY, barTop), 390, 52)
							: new DOMRect();
					});
			const swapButton = () =>
				screen.getByRole("button", { name: "Vaihda suuntaa" });

			beforeEach(() => {
				window.scrollBy = vi.fn();
			});

			afterEach(() => {
				vi.restoreAllMocks();
			});

			it("opening the picker brings it into view under the bar", () => {
				renderRoute();
				scrollPage(300);

				fireEvent.click(pickerButton());

				expect(pickerButton()).toHaveAttribute("aria-expanded", "true");
				// To 68 px: the bar stays where it was tapped
				expect(window.scrollBy).toHaveBeenCalledExactlyOnceWith({
					top: -232,
					behavior: "instant",
				});
			});

			it("a picker left open comes back into view instead of closing", () => {
				renderRoute();
				fireEvent.click(pickerButton());
				scrollPage(500, 250);

				fireEvent.click(pickerButton());

				expect(pickerButton()).toHaveAttribute("aria-expanded", "true");
				expect(window.scrollBy).toHaveBeenCalledExactlyOnceWith({
					top: -432,
					behavior: "instant",
				});
			});

			it("a picker right behind the bar counts as out of sight", () => {
				renderRoute();
				fireEvent.click(pickerButton());
				// It ends 30 px from the top of the screen, and the bar at 52 px
				scrollPage(340, 250);

				fireEvent.click(pickerButton());

				expect(pickerButton()).toHaveAttribute("aria-expanded", "true");
			});

			it("the picker opens below a bar that sticks under the status bar", () => {
				renderRoute();
				scrollPage(300, 0, 71);

				fireEvent.click(pickerButton());

				expect(window.scrollBy).toHaveBeenCalledExactlyOnceWith({
					top: -303,
					behavior: "instant",
				});
			});

			it("closing a picker that is partly in view shows the board from its start", () => {
				renderRoute();
				fireEvent.click(pickerButton());
				scrollPage(200, 250);

				fireEvent.click(pickerButton());

				expect(pickerButton()).toHaveAttribute("aria-expanded", "false");
				expect(window.scrollBy).toHaveBeenCalledExactlyOnceWith({
					top: -132,
					behavior: "instant",
				});
			});

			it("locating shows the new board from its start", async () => {
				Object.defineProperty(navigator, "geolocation", {
					configurable: true,
					writable: true,
					value: {
						getCurrentPosition: (success: PositionCallback) =>
							success({
								coords: { latitude: 60.4518, longitude: 22.2666 },
							} as GeolocationPosition),
					},
				});
				const { container } = renderRoute();
				fireEvent.click(pickerButton());
				scrollPage(110, 250);
				const pushState = vi.spyOn(window.history, "pushState");

				fireEvent.click(screen.getByRole("button", { name: "Paikanna" }));

				await waitFor(() =>
					expect(container.querySelector("h1")?.textContent).toBe(
						"h1Trains Turku → Tampere",
					),
				);
				expect(window.scrollBy).toHaveBeenCalledExactlyOnceWith({
					top: -42,
					behavior: "instant",
				});
				await waitFor(() => expect(pushState).toHaveBeenCalled());
				expect(
					vi.mocked(window.scrollBy).mock.invocationCallOrder[0],
				).toBeLessThan(pushState.mock.invocationCallOrder[0]);
			});

			it("the browser may move the rows only while the picker opens or closes", async () => {
				const { container } = renderRoute();
				const page = container.firstElementChild;
				const isAnchoringOff = "max-sm:[overflow-anchor:none]";
				expect(page).not.toHaveClass(isAnchoringOff);

				fireEvent.click(pickerButton());

				expect(page).toHaveClass(isAnchoringOff);
				// Later, a train that leaves must not move the rows under it
				await waitFor(() => expect(page).not.toHaveClass(isAnchoringOff));
				expect(pickerButton()).toHaveAttribute("aria-expanded", "true");
			});

			it("the bar sticks on phones, and any board leaves room to scroll to it", () => {
				const { container, unmount } = renderRoute();
				expect(
					container.querySelector("h1")?.closest('[class~="max-sm:sticky"]'),
				).toBeInTheDocument();
				expect(container.firstElementChild).toHaveClass("max-sm:min-h-lvh");
				unmount();

				// The home page without a saved route has no board
				localStorageMock.clear();
				const home = render(<StationManager stations={mockStations} />);
				expect(home.container.firstElementChild).not.toHaveClass(
					"max-sm:min-h-lvh",
				);
			});

			it("the page stays still when the bar is in its own place", () => {
				renderRoute();
				scrollPage(40);

				fireEvent.click(pickerButton());

				expect(pickerButton()).toHaveAttribute("aria-expanded", "true");
				expect(window.scrollBy).not.toHaveBeenCalled();
			});

			it("a swap scrolls to the start of the board before the address changes", async () => {
				const { container } = renderRoute();
				scrollPage(300);
				const pushState = vi.spyOn(window.history, "pushState");

				fireEvent.click(swapButton());

				await waitFor(() =>
					expect(container.querySelector("h1")?.textContent).toBe(
						"h1Trains Tampere → Helsinki",
					),
				);
				expect(window.scrollBy).toHaveBeenCalledExactlyOnceWith({
					top: -232,
					behavior: "instant",
				});
				// The browser saves the place when the address changes
				expect(
					vi.mocked(window.scrollBy).mock.invocationCallOrder[0],
				).toBeLessThan(pushState.mock.invocationCallOrder[0]);
			});

			it("a swap does not scroll on a wide screen, where the bar does not stick", async () => {
				vi.spyOn(window, "matchMedia").mockImplementation(
					(query) =>
						({ matches: query === "(min-width: 40rem)" }) as MediaQueryList,
				);
				const { container } = renderRoute();
				scrollPage(300);

				fireEvent.click(swapButton());

				await waitFor(() =>
					expect(container.querySelector("h1")?.textContent).toBe(
						"h1Trains Tampere → Helsinki",
					),
				);
				expect(window.scrollBy).not.toHaveBeenCalled();
			});
		});
	});

	describe("station board", () => {
		const pickerButton = () =>
			screen.getByRole("button", { name: /^selectStations/ });
		const departure = () => screen.findByRole("link", { name: /Tampere/ });
		const listInput = (label: "Mistä" | "Mihin") =>
			screen
				.getByText(label)
				.nextElementSibling?.querySelector("input") as HTMLInputElement;
		const setUrl = (url: string) => window.history.replaceState({}, "", url);

		beforeEach(() => {
			setUrl("/hki/");
		});

		afterEach(() => {
			setUrl("/");
			vi.restoreAllMocks();
		});

		it("a page with only a departure station keeps the picker closed and shows the board", async () => {
			render(
				<StationManager stations={mockStations} initialFromStation="HKI" />,
			);

			expect(await departure()).toHaveAttribute("href", "/hki/tpe/");
			expect(pickerButton()).toHaveAttribute("aria-expanded", "false");
			expect(screen.queryByTestId("station-listbox")).not.toBeInTheDocument();
			expect(listInput("Mihin")).not.toHaveFocus();
		});

		it("without a departure station the empty state shows", () => {
			setUrl("/");
			render(<StationManager stations={mockStations} />);

			expect(screen.getByText("emptyStateTitle")).toBeInTheDocument();
			expect(pickerButton()).toHaveAttribute("aria-expanded", "true");
			expect(fetchStationDepartures).not.toHaveBeenCalled();
		});

		it("picking a departure station in the picker opens the destination list", async () => {
			setUrl("/");
			render(<StationManager stations={mockStations} />);

			fireEvent.click(listInput("Mistä"));
			fireEvent.click(await screen.findByText("Helsinki (HKI)"));

			await waitFor(() => expect(listInput("Mihin")).toHaveFocus());
			expect(listInput("Mihin")).toHaveAttribute("aria-expanded", "true");
			expect(pickerButton()).toHaveAttribute("aria-expanded", "true");

			// Closing the picker instead of choosing a destination
			fireEvent.mouseDown(pickerButton());
			fireEvent.click(pickerButton());
			expect(pickerButton()).toHaveAttribute("aria-expanded", "false");
			expect(screen.queryByTestId("station-listbox")).not.toBeInTheDocument();
			expect(await departure()).toBeInTheDocument();
		});

		it("picking a destination in the picker shows its board from the top", async () => {
			render(
				<StationManager stations={mockStations} initialFromStation="HKI" />,
			);
			fireEvent.click(pickerButton());
			fireEvent.click(listInput("Mihin"));
			expect(window.scrollTo).not.toHaveBeenCalled();

			fireEvent.click(await screen.findByText("Tampere (TPE)"));

			await waitFor(() => expect(window.location.pathname).toBe("/hki/tpe/"));
			expect(pickerButton()).toHaveAttribute("aria-expanded", "false");
			expect(window.scrollTo).toHaveBeenCalledExactlyOnceWith({
				top: 0,
				behavior: "instant",
			});
		});

		const clearButton = () =>
			screen.queryByRole("button", { name: "clearDestination" });

		it("clearing the destination shows all trains of the station", async () => {
			setUrl("/hki/tpe/");
			const { container } = render(
				<StationManager
					stations={mockStations}
					initialFromStation="HKI"
					initialToStation="TPE"
				/>,
			);
			fireEvent.click(pickerButton());
			clearButton()?.focus();

			fireEvent.click(clearButton() as HTMLElement);

			expect(await departure()).toBeInTheDocument();
			expect(window.location.pathname).toBe("/hki/");
			expect(localStorage.getItem("selectedDestination")).toBeNull();
			expect(listInput("Mihin")).toHaveValue("allTrains");
			expect(clearButton()).not.toBeInTheDocument();
			expect(screen.queryByTestId("station-listbox")).not.toBeInTheDocument();
			// The board is what the reader wants to see now
			expect(pickerButton()).toHaveAttribute("aria-expanded", "false");
			// The button is gone, so the focus moves to the name of the new view
			expect(container.querySelector("h1")).toHaveFocus();
			expect(window.scrollTo).toHaveBeenCalledExactlyOnceWith({
				top: 0,
				behavior: "instant",
			});
		});

		it("clearing works while the destination list is open", async () => {
			setUrl("/hki/tpe/");
			render(
				<StationManager
					stations={mockStations}
					initialFromStation="HKI"
					initialToStation="TPE"
				/>,
			);
			fireEvent.click(listInput("Mihin"));
			await screen.findByTestId("station-listbox");

			fireEvent.mouseDown(clearButton() as HTMLElement);
			fireEvent.click(clearButton() as HTMLElement);

			await waitFor(() => expect(window.location.pathname).toBe("/hki/"));
			expect(screen.queryByTestId("station-listbox")).not.toBeInTheDocument();
		});

		it("the picker stays open when the destination is cleared without a departure station", async () => {
			setUrl("/");
			localStorageMock.setItem("selectedDestination", "TPE");
			render(<StationManager stations={mockStations} />);
			await waitFor(() => expect(clearButton()).toBeInTheDocument());

			fireEvent.click(clearButton() as HTMLElement);

			await waitFor(() => expect(listInput("Mihin")).toHaveValue(""));
			expect(pickerButton()).toHaveAttribute("aria-expanded", "true");
		});

		it("the destination list offers all trains of the station", async () => {
			setUrl("/hki/tpe/");
			render(
				<StationManager
					stations={mockStations}
					initialFromStation="HKI"
					initialToStation="TPE"
				/>,
			);
			fireEvent.click(pickerButton());
			fireEvent.click(listInput("Mihin"));

			fireEvent.click(await screen.findByText("allTrains"));

			expect(await departure()).toBeInTheDocument();
			expect(window.location.pathname).toBe("/hki/");
			expect(pickerButton()).toHaveAttribute("aria-expanded", "false");
			expect(screen.queryByTestId("station-listbox")).not.toBeInTheDocument();
		});

		it("all trains can be chosen right after the departure station", async () => {
			setUrl("/");
			render(<StationManager stations={mockStations} />);
			fireEvent.click(listInput("Mihin"));
			await screen.findByTestId("station-listbox");
			// All trains of which station?
			expect(screen.queryByText("allTrains")).not.toBeInTheDocument();

			fireEvent.click(listInput("Mistä"));
			fireEvent.click(await screen.findByText("Helsinki (HKI)"));
			fireEvent.click(await screen.findByText("allTrains"));

			expect(await departure()).toBeInTheDocument();
			expect(pickerButton()).toHaveAttribute("aria-expanded", "false");
		});

		it("there is nothing to clear without a destination", () => {
			render(
				<StationManager stations={mockStations} initialFromStation="HKI" />,
			);

			expect(clearButton()).not.toBeInTheDocument();
		});

		it("a new departure station keeps the destination, and no list opens", async () => {
			setUrl("/hki/tpe/");
			render(
				<StationManager
					stations={mockStations}
					initialFromStation="HKI"
					initialToStation="TPE"
				/>,
			);

			fireEvent.click(listInput("Mistä"));
			fireEvent.click(await screen.findByText("Turku (TKU)"));

			await waitFor(() => expect(window.location.pathname).toBe("/tku/tpe/"));
			expect(screen.queryByTestId("station-listbox")).not.toBeInTheDocument();
		});

		// The list has only the stations of the trains nearest in time, so it
		// lacks stations with a few trains a day
		it("keeps a destination that the list lacks", async () => {
			setUrl("/hki/tku/");
			render(
				<StationManager
					stations={mockStations}
					initialFromStation="HKI"
					initialToStation="TKU"
				/>,
			);

			expect(await screen.findByText("noTrainsInWindow")).toBeInTheDocument();
			await waitFor(() =>
				expect(listInput("Mihin")).toHaveValue("Turku (TKU)"),
			);
			expect(window.location.pathname).toBe("/hki/tku/");
			expect(localStorage.getItem("selectedDestination")).toBe("TKU");
			expect(pickerButton()).toHaveAttribute("aria-expanded", "false");
			expect(screen.queryByTestId("station-listbox")).not.toBeInTheDocument();
		});

		it("restoring only a departure station on PWA launch shows its board", async () => {
			setUrl("/?source=pwa");
			localStorageMock.setItem("selectedOrigin", "HKI");

			render(<StationManager stations={mockStations} />);

			expect(await departure()).toBeInTheDocument();
			expect(window.location.pathname).toBe("/hki/");
			expect(pickerButton()).toHaveAttribute("aria-expanded", "false");
			expect(screen.queryByTestId("station-listbox")).not.toBeInTheDocument();
		});

		it("restoring only a departure station on the home page shows its board", async () => {
			setUrl("/");
			localStorageMock.setItem("selectedOrigin", "HKI");

			render(<StationManager stations={mockStations} />);

			expect(await departure()).toBeInTheDocument();
			expect(pickerButton()).toHaveAttribute("aria-expanded", "false");
		});

		it("the picker stays open when only a destination is known", async () => {
			setUrl("/");
			localStorageMock.setItem("selectedDestination", "TPE");

			render(<StationManager stations={mockStations} />);

			await waitFor(() =>
				expect(listInput("Mihin")).toHaveValue("Tampere (TPE)"),
			);
			expect(screen.getByText("emptyStateTitle")).toBeInTheDocument();
			expect(pickerButton()).toHaveAttribute("aria-expanded", "true");
		});

		it("the picker closes when a departure station completes the route", async () => {
			setUrl("/");
			localStorageMock.setItem("selectedDestination", "TPE");
			render(<StationManager stations={mockStations} />);
			await waitFor(() =>
				expect(listInput("Mihin")).toHaveValue("Tampere (TPE)"),
			);
			expect(pickerButton()).toHaveAttribute("aria-expanded", "true");

			fireEvent.click(listInput("Mistä"));
			fireEvent.click(await screen.findByText("Helsinki (HKI)"));

			await waitFor(() => expect(window.location.pathname).toBe("/hki/tpe/"));
			expect(pickerButton()).toHaveAttribute("aria-expanded", "false");
		});

		it.each(["emptyStateLocate", "Paikanna"])(
			"locating the nearest station shows its board (%s)",
			async (button) => {
				setUrl("/");
				// The station that is found can't be the destination too
				localStorageMock.setItem("selectedDestination", "HKI");
				Object.defineProperty(navigator, "geolocation", {
					configurable: true,
					writable: true,
					value: {
						getCurrentPosition: (success: PositionCallback) =>
							success({
								coords: { latitude: 60.1699, longitude: 24.9384 },
							} as GeolocationPosition),
					},
				});
				vi.spyOn(console, "log").mockImplementation(() => {});
				render(<StationManager stations={mockStations} />);

				fireEvent.click(screen.getByRole("button", { name: button }));

				expect(await departure()).toHaveAttribute("href", "/hki/tpe/");
				expect(pickerButton()).toHaveAttribute("aria-expanded", "false");
				expect(screen.queryByTestId("station-listbox")).not.toBeInTheDocument();
			},
		);

		it("choosing a train opens its route from the top, and Back returns to the board", async () => {
			render(
				<StationManager stations={mockStations} initialFromStation="HKI" />,
			);
			const scrolledAt: string[] = [];
			vi.mocked(window.scrollTo).mockImplementation(() => {
				scrolledAt.push(window.location.pathname);
			});
			const pages = window.history.length;

			fireEvent.click(await departure());

			await waitFor(() => expect(window.location.pathname).toBe("/hki/tpe/"));
			expect(window.history.length).toBe(pages + 1);
			expect(localStorageMock.getItem("selectedDestination")).toBe("TPE");
			expect(pickerButton()).toHaveAttribute("aria-expanded", "false");
			expect(fetchTrains).toHaveBeenCalled();
			// Before the address changes, or Back would return far down the page
			expect(scrolledAt).toEqual(["/hki/"]);

			// Back closes what was opened on the route page
			fireEvent.click(pickerButton());
			fireEvent.click(listInput("Mihin"));
			expect(pickerButton()).toHaveAttribute("aria-expanded", "true");
			expect(await screen.findByTestId("station-listbox")).toBeInTheDocument();
			window.history.back();

			expect(await departure()).toBeInTheDocument();
			expect(window.location.pathname).toBe("/hki/");
			expect(pickerButton()).toHaveAttribute("aria-expanded", "false");
			expect(screen.queryByTestId("station-listbox")).not.toBeInTheDocument();
		});

		describe("the focus", () => {
			const heading = () => screen.getByRole("heading", { level: 1 });
			const showsRoute = () =>
				waitFor(() =>
					expect(heading()).toHaveTextContent("h1Trains Helsinki → Tampere"),
				);
			/** Goes from the station board to a train's route. */
			const openRoute = async () => {
				render(
					<StationManager stations={mockStations} initialFromStation="HKI" />,
				);
				const link = await departure();
				link.focus();
				fireEvent.click(link);
				await showsRoute();
			};
			const goBack = async () => {
				window.history.back();
				await departure();
			};

			it("stays where it is when the page loads", async () => {
				const { unmount } = render(
					<StationManager stations={mockStations} initialFromStation="HKI" />,
				);
				await departure();
				expect(document.body).toHaveFocus();
				unmount();

				// Also when the installed app brings back the last route
				setUrl("/?source=pwa");
				localStorageMock.setItem("selectedOrigin", "HKI");
				localStorageMock.setItem("selectedDestination", "TPE");
				render(<StationManager stations={mockStations} />);
				await showsRoute();
				await screen.findByText("noTrainsInWindow");
				expect(document.body).toHaveFocus();
			});

			it("goes to the new heading when a train is chosen, without scrolling", async () => {
				const focus = vi.spyOn(HTMLHeadingElement.prototype, "focus");
				const headingAtFocus: (string | null)[] = [];
				focus.mockImplementation(function (this: HTMLElement, options) {
					headingAtFocus.push(this.textContent);
					HTMLElement.prototype.focus.call(this, options);
				});

				await openRoute();

				expect(heading()).toHaveFocus();
				expect(headingAtFocus).toEqual(["h1Trains Helsinki → Tampere"]);
				expect(focus).toHaveBeenCalledWith({ preventScroll: true });
			});

			it("goes to the heading after Back and Forward when its element is gone", async () => {
				await openRoute();
				// Only a route has this button
				screen.getByRole("button", { name: "Vaihda suuntaa" }).focus();

				await goBack();
				expect(heading()).toHaveTextContent("h1DeparturesFrom Helsinki");
				expect(heading()).toHaveFocus();

				(await departure()).focus();
				window.history.forward();
				await showsRoute();
				expect(heading()).toHaveFocus();
			});

			it("stays on an element that is still there after Back and Forward", async () => {
				await openRoute();
				pickerButton().focus();

				await goBack();
				expect(pickerButton()).toHaveFocus();

				window.history.forward();
				await showsRoute();
				expect(pickerButton()).toHaveFocus();
			});

			it("leaves the picker when Back closes it", async () => {
				await openRoute();
				fireEvent.click(pickerButton());
				listInput("Mihin").focus();

				await goBack();

				expect(pickerButton()).toHaveAttribute("aria-expanded", "false");
				expect(heading()).toHaveFocus();
			});

			it("stays in the picker after Back on a wide screen, where it never closes", async () => {
				vi.spyOn(window, "matchMedia").mockImplementation(
					(query) =>
						({ matches: query === "(min-width: 40rem)" }) as MediaQueryList,
				);
				await openRoute();
				listInput("Mihin").focus();

				await goBack();

				expect(listInput("Mihin")).toHaveFocus();
			});

			it("does not go to the heading when a destination is chosen in the picker", async () => {
				render(
					<StationManager stations={mockStations} initialFromStation="HKI" />,
				);
				await departure();
				fireEvent.click(pickerButton());
				listInput("Mihin").focus();
				fireEvent.click(await screen.findByText("Tampere (TPE)"));

				await showsRoute();
				await screen.findByText("noTrainsInWindow");

				expect(heading()).not.toHaveFocus();
			});
		});

		describe.each(["pwa", "shortcut"])("a launch with source=%s", (source) => {
			const launch = (destination?: string) => {
				setUrl(`/?source=${source}`);
				localStorageMock.setItem("selectedOrigin", "HKI");
				if (destination) {
					localStorageMock.setItem("selectedDestination", destination);
				}
				const pushState = vi.spyOn(window.history, "pushState");
				render(<StationManager stations={mockStations} />);
				/** The addresses that Back can return from. */
				return () => pushState.mock.calls.map(([, , url]) => url);
			};

			it("adds no history entry for a saved station, and Back from a train returns to it", async () => {
				const addedPages = launch();
				const link = await departure();
				expect(window.location.pathname).toBe("/hki/");
				expect(addedPages()).toEqual([]);

				fireEvent.click(link);
				await waitFor(() => expect(window.location.pathname).toBe("/hki/tpe/"));
				expect(addedPages()).toEqual(["/hki/tpe/"]);

				window.history.back();
				expect(await departure()).toBeInTheDocument();
				expect(window.location.pathname).toBe("/hki/");
				expect(localStorageMock.getItem("selectedOrigin")).toBe("HKI");
			});

			it("adds no history entry for a saved route, and Back from a new destination returns to it", async () => {
				vi.mocked(fetchTrainsLeavingFromStation).mockResolvedValue(
					mockStations.slice(1),
				);
				const addedPages = launch("TPE");
				await screen.findByText("noTrainsInWindow");
				expect(window.location.pathname).toBe("/hki/tpe/");
				expect(addedPages()).toEqual([]);

				fireEvent.click(listInput("Mihin"));
				fireEvent.click(await screen.findByText("Turku (TKU)"));
				await waitFor(() => expect(window.location.pathname).toBe("/hki/tku/"));
				expect(addedPages()).toEqual(["/hki/tku/"]);

				window.history.back();
				await waitFor(() =>
					expect(listInput("Mihin")).toHaveValue("Tampere (TPE)"),
				);
				expect(window.location.pathname).toBe("/hki/tpe/");
			});
		});
	});

	describe("hiding slow trains", () => {
		const checkbox = () =>
			screen.queryByRole("checkbox", { name: "hideSlowTrains" });

		it("keeps the choice made in the picker", () => {
			render(
				<StationManager
					stations={mockStations}
					initialFromStation="HKI"
					initialToStation="TPE"
				/>,
			);
			expect(checkbox()).not.toBeChecked();

			fireEvent.click(checkbox() as HTMLElement);

			expect(checkbox()).toBeChecked();
			expect(localStorage.getItem("hideSlowTrains")).toBe("true");
		});

		it("is not offered before a destination is chosen", () => {
			render(
				<StationManager stations={mockStations} initialFromStation="HKI" />,
			);

			expect(checkbox()).not.toBeInTheDocument();
		});
	});

	it("shows loading state when fetching destinations", async () => {
		const { getByText, findByText, container } = render(
			<StationManagerTestWrapper stations={mockStations} />,
		);

		// Select a station
		const fromInput =
			getByText("Mistä").nextElementSibling?.querySelector("input");
		if (fromInput) {
			fireEvent.focus(fromInput);
			fireEvent.input(fromInput, { target: { value: "Helsinki" } });

			// Wait for the dropdown to appear
			await waitFor(() => {
				const dropdown = container.querySelector(
					'[data-testid="station-listbox"]',
				);
				expect(dropdown).toBeInTheDocument();
			});

			// Find and click the station option
			const stationOption = await findByText("Helsinki (HKI)");
			fireEvent.click(stationOption);
		}

		// Check if loading state is shown (skeleton animation)
		expect(container.querySelector(".skeleton")).toBeInTheDocument();

		// Wait for destinations to load
		await waitFor(() => {
			expect(container.querySelector(".skeleton")).not.toBeInTheDocument();
		});
	});

	it("updates available destinations when origin station is selected", async () => {
		const { getByText, findByText, container } = render(
			<StationManagerTestWrapper stations={mockStations} />,
		);

		// Select origin station
		const fromInput =
			getByText("Mistä").nextElementSibling?.querySelector("input");
		if (fromInput) {
			fireEvent.focus(fromInput);
			fireEvent.input(fromInput, { target: { value: "Helsinki" } });

			// Wait for the dropdown to appear
			await waitFor(() => {
				const dropdown = container.querySelector(
					'[data-testid="station-listbox"]',
				);
				expect(dropdown).toBeInTheDocument();
			});

			// Find and click the station option
			const stationOption = await findByText("Helsinki (HKI)");
			fireEvent.click(stationOption);
		}

		// Wait for destinations to load
		await waitFor(() => {
			expect(fetchTrainsLeavingFromStation).toHaveBeenCalledWith("HKI");
		});

		// Check if destination list is updated
		const toInput =
			getByText("Mihin").nextElementSibling?.querySelector("input");
		if (toInput) {
			fireEvent.focus(toInput);
			fireEvent.input(toInput, { target: { value: "" } });

			// Wait for the dropdown to appear
			await waitFor(() => {
				const dropdown = container.querySelector(
					'[data-testid="station-listbox"]',
				);
				expect(dropdown).toBeInTheDocument();
			});

			// Find and verify the destination option
			const destinationOption = await findByText("Tampere (TPE)");
			expect(destinationOption).toBeInTheDocument();
		}
	});

	it("handles error when fetching destinations", async () => {
		(
			fetchTrainsLeavingFromStation as Mock<
				typeof fetchTrainsLeavingFromStation
			>
		).mockRejectedValue(new Error("Failed to fetch"));

		// Suppress error log for this test
		const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});

		const { getByText, findByText, container } = render(
			<StationManagerTestWrapper stations={mockStations} />,
		);

		// Select origin station
		const fromInput =
			getByText("Mistä").nextElementSibling?.querySelector("input");
		if (fromInput) {
			fireEvent.focus(fromInput);
			fireEvent.input(fromInput, { target: { value: "Helsinki" } });

			// Wait for the dropdown to appear
			await waitFor(() => {
				const dropdown = container.querySelector(
					'[data-testid="station-listbox"]',
				);
				expect(dropdown).toBeInTheDocument();
			});

			// Find and click the station option
			const stationOption = await findByText("Helsinki (HKI)");
			fireEvent.click(stationOption);
		}

		// Wait for error to occur and fallback to all stations
		await waitFor(() => {
			expect(fetchTrainsLeavingFromStation).toHaveBeenCalledWith("HKI");
		});

		// Check if all stations are available in destination list
		const toInput =
			getByText("Mihin").nextElementSibling?.querySelector("input");
		if (toInput) {
			fireEvent.focus(toInput);
			fireEvent.input(toInput, { target: { value: "" } });

			// Wait for the dropdown to appear
			await waitFor(() => {
				const dropdown = container.querySelector(
					'[data-testid="station-listbox"]',
				);
				expect(dropdown).toBeInTheDocument();
			});

			// Find and verify both stations are available
			const tampereOption = await findByText("Tampere (TPE)");
			const turkuOption = await findByText("Turku (TKU)");
			expect(tampereOption).toBeInTheDocument();
			expect(turkuOption).toBeInTheDocument();
		}

		errorSpy.mockRestore();
	});

	it("clears a destination that is not a station", async () => {
		render(
			<StationManager
				stations={mockStations}
				initialFromStation="HKI"
				initialToStation="XYZ"
			/>,
		);

		// Wait for destinations to load and verify destination is cleared
		await waitFor(() => {
			expect(localStorageMock.removeItem).toHaveBeenCalledWith(
				"selectedDestination",
			);
		});
	});

	// DaisyUI's .collapse sets `isolation: isolate`, which makes the station
	// selector its own stacking context. The dropdown's own z-50 is therefore
	// trapped inside it, so without an explicit z-index on the collapse itself
	// the board's rows (a later sibling) paint over the open dropdown.
	it("does not raise the station selector while every dropdown is closed", () => {
		// Bare StationManager, not the wrapper: the wrapper forces openList to "from".
		const { container } = render(<StationManager stations={mockStations} />);

		expect(container.querySelector(".collapse")).not.toHaveClass("z-50");
	});

	it("raises the station selector above the train list while a dropdown is open", async () => {
		const { getByText, container } = render(
			<StationManagerTestWrapper stations={mockStations} />,
		);

		const fromInput =
			getByText("Mistä").nextElementSibling?.querySelector("input");
		expect(fromInput).toBeTruthy();
		fireEvent.focus(fromInput as HTMLInputElement);

		await waitFor(() => {
			expect(
				container.querySelector('[data-testid="station-listbox"]'),
			).toBeInTheDocument();
		});

		expect(container.querySelector(".collapse")).toHaveClass("z-50");
	});

	describe("geolocation functionality", () => {
		let mockGeolocation: {
			getCurrentPosition: ReturnType<typeof vi.fn>;
		};

		beforeEach(() => {
			// Mock geolocation
			mockGeolocation = {
				getCurrentPosition: vi.fn(),
			};
			Object.defineProperty(global.navigator, "geolocation", {
				value: mockGeolocation,
				writable: true,
			});

			// Mock window.alert
			vi.spyOn(window, "alert").mockImplementation(() => {});
		});

		afterEach(() => {
			vi.restoreAllMocks();
		});

		it("finds nearest station when geolocation is successful", async () => {
			// Mock successful geolocation (Helsinki coordinates)
			const mockPosition = {
				coords: {
					latitude: 60.1699,
					longitude: 24.9384,
				},
			};

			mockGeolocation.getCurrentPosition.mockImplementation((success) => {
				success(mockPosition);
			});

			render(<StationManager stations={mockStations} />);

			const locationButton = screen.getByRole("button", { name: "Paikanna" });
			fireEvent.click(locationButton);

			await waitFor(() => {
				expect(localStorageMock.setItem).toHaveBeenCalledWith(
					"selectedOrigin",
					"HKI",
				);
			});
		});

		it("shows error when geolocation is not supported", async () => {
			// Remove geolocation support
			Object.defineProperty(global.navigator, "geolocation", {
				value: undefined,
				writable: true,
			});

			render(<StationManager stations={mockStations} />);

			const locationButton = screen.getByRole("button", { name: "Paikanna" });
			fireEvent.click(locationButton);

			expect(
				screen.getByText("Selaimesi ei tue paikannusta"),
			).toBeInTheDocument();
		});

		it("shows error when geolocation permission is denied", async () => {
			const mockError = {
				code: 1, // PERMISSION_DENIED
				message: "User denied the request for Geolocation.",
			};

			mockGeolocation.getCurrentPosition.mockImplementation(
				(_success, error) => {
					error(mockError);
				},
			);

			render(<StationManager stations={mockStations} />);

			const locationButton = screen.getByRole("button", { name: "Paikanna" });
			fireEvent.click(locationButton);

			await waitFor(() => {
				expect(
					screen.getByText(
						"Paikannus on estetty. Salli se selaimen asetuksista.",
					),
				).toBeInTheDocument();
			});
		});

		it("shows error when location is outside Finland", async () => {
			// Mock location outside Finland (London coordinates)
			const mockPosition = {
				coords: {
					latitude: 51.5074,
					longitude: -0.1278,
				},
			};

			mockGeolocation.getCurrentPosition.mockImplementation((success) => {
				success(mockPosition);
			});

			render(<StationManager stations={mockStations} />);

			const locationButton = screen.getByRole("button", { name: "Paikanna" });
			fireEvent.click(locationButton);

			await waitFor(() => {
				expect(
					screen.getByText("Paikannus toimii vain Suomessa"),
				).toBeInTheDocument();
			});
		});

		it("swaps stations when nearest station is same as destination", async () => {
			// Set initial state with HKI as destination
			localStorageMock.setItem("selectedOrigin", "TPE");
			localStorageMock.setItem("selectedDestination", "HKI");

			// Mock geolocation to Helsinki (which is the destination)
			const mockPosition = {
				coords: {
					latitude: 60.1699,
					longitude: 24.9384,
				},
			};

			mockGeolocation.getCurrentPosition.mockImplementation((success) => {
				success(mockPosition);
			});

			render(
				<StationManager
					stations={mockStations}
					initialFromStation="TPE"
					initialToStation="HKI"
				/>,
			);

			const locationButton = screen.getByRole("button", { name: "Paikanna" });
			fireEvent.click(locationButton);

			await waitFor(() => {
				// Should swap: origin becomes HKI, destination becomes TPE
				expect(localStorageMock.setItem).toHaveBeenCalledWith(
					"selectedOrigin",
					"HKI",
				);
				expect(localStorageMock.setItem).toHaveBeenCalledWith(
					"selectedDestination",
					"TPE",
				);
			});
		});

		it("shows loading state while getting location", async () => {
			let resolveGeolocation: (position: GeolocationPosition) => void =
				() => {};
			const geolocationPromise = new Promise<GeolocationPosition>((resolve) => {
				resolveGeolocation = resolve;
			});

			mockGeolocation.getCurrentPosition.mockImplementation((success) => {
				geolocationPromise.then(success);
			});

			render(<StationManager stations={mockStations} />);

			const locationButton = screen.getByRole("button", { name: "Paikanna" });
			fireEvent.click(locationButton);

			// Button should show loading state
			expect(locationButton.className).toContain("animate-pulse");

			// Resolve geolocation
			resolveGeolocation?.({
				coords: {
					latitude: 60.1699,
					longitude: 24.9384,
					accuracy: 10,
					altitude: null,
					altitudeAccuracy: null,
					heading: null,
					speed: null,
				},
				timestamp: Date.now(),
			} as GeolocationPosition);

			await waitFor(() => {
				expect(locationButton.className).not.toContain("animate-bounce-subtle");
			});
		});

		it("prevents multiple simultaneous geolocation requests", async () => {
			let callCount = 0;
			mockGeolocation.getCurrentPosition.mockImplementation(() => {
				callCount++;
				// Don't resolve to simulate ongoing request
			});

			render(<StationManager stations={mockStations} />);

			const locationButton = screen.getByRole("button", { name: "Paikanna" });

			// Click multiple times rapidly
			fireEvent.click(locationButton);
			fireEvent.click(locationButton);
			fireEvent.click(locationButton);

			// Should only make one geolocation call
			expect(callCount).toBe(1);
		});

		it("handles geolocation timeout error", async () => {
			const mockError = {
				code: 3, // TIMEOUT
				message: "Timeout expired",
			};

			mockGeolocation.getCurrentPosition.mockImplementation(
				(_success, error) => {
					error(mockError);
				},
			);

			render(<StationManager stations={mockStations} />);

			const locationButton = screen.getByRole("button", { name: "Paikanna" });
			fireEvent.click(locationButton);

			await waitFor(() => {
				expect(screen.getByText("Timeout expired")).toBeInTheDocument();
			});
		});

		it("calculates nearest station correctly", async () => {
			// Mock position closer to Tampere than Helsinki
			const mockPosition = {
				coords: {
					latitude: 61.4978, // Tampere coordinates
					longitude: 23.7609,
				},
			};

			mockGeolocation.getCurrentPosition.mockImplementation((success) => {
				success(mockPosition);
			});

			render(<StationManager stations={mockStations} />);

			const locationButton = screen.getByRole("button", { name: "Paikanna" });
			fireEvent.click(locationButton);

			await waitFor(() => {
				expect(localStorageMock.setItem).toHaveBeenCalledWith(
					"selectedOrigin",
					"TPE", // Should select Tampere as it's closer
				);
			});
		});
	});

	describe("PWA and URL handling", () => {
		let originalHistory: History;
		let originalVisibilityState: string;
		// window.location is non-configurable under the vmThreads pool, so set
		// the real jsdom URL through the real History API instead of mocking it.
		let setUrl: (url: string) => void;

		beforeEach(() => {
			originalHistory = window.history;
			originalVisibilityState = document.visibilityState;

			const realReplaceState =
				originalHistory.replaceState.bind(originalHistory);
			setUrl = (url) => realReplaceState({}, "", url);
			setUrl("/");

			// Mock document.visibilityState
			Object.defineProperty(document, "visibilityState", {
				value: "visible",
				writable: true,
			});

			// Mock history API
			const mockHistory = {
				pushState: vi.fn(),
				replaceState: vi.fn(),
			};
			Object.defineProperty(window, "history", {
				value: mockHistory,
				writable: true,
				configurable: true,
			});
		});

		afterEach(() => {
			Object.defineProperty(window, "history", {
				value: originalHistory,
				writable: true,
				configurable: true,
			});
			setUrl("/");
			Object.defineProperty(document, "visibilityState", {
				value: originalVisibilityState,
				writable: true,
			});
			vi.restoreAllMocks();
		});

		it("restores route from localStorage on PWA launch", async () => {
			// Set PWA launch parameters
			setUrl("/?source=pwa");
			localStorageMock.setItem("selectedOrigin", "HKI");
			localStorageMock.setItem("selectedDestination", "TPE");

			render(<StationManager stations={mockStations} />);

			await waitFor(() => {
				expect(window.history.replaceState).toHaveBeenCalledWith(
					{},
					"",
					"/hki/tpe/",
				);
			});
		});

		it("updates URL when stations change", async () => {
			const { getByText, findByText, container } = render(
				<StationManager stations={mockStations} />,
			);

			// Select a station to trigger URL update
			const fromInput =
				getByText("Mistä").nextElementSibling?.querySelector("input");
			if (fromInput) {
				fireEvent.focus(fromInput);
				fireEvent.input(fromInput, { target: { value: "Helsinki" } });

				// Wait for the dropdown to appear
				await waitFor(() => {
					const dropdown = container.querySelector(
						'[data-testid="station-listbox"]',
					);
					expect(dropdown).toBeInTheDocument();
				});

				// Find and click the station option
				const stationOption = await findByText("Helsinki (HKI)");
				fireEvent.click(stationOption);
			}

			// Wait for URL to be updated
			await waitFor(() => {
				expect(window.history.pushState).toHaveBeenCalledWith({}, "", "/hki/");
			});
		});

		it("updates URL when both stations are selected", async () => {
			const { getByText, findByText, container } = render(
				<StationManager stations={mockStations} />,
			);

			// Select origin station
			const fromInput =
				getByText("Mistä").nextElementSibling?.querySelector("input");
			if (fromInput) {
				fireEvent.focus(fromInput);
				fireEvent.input(fromInput, { target: { value: "Helsinki" } });

				await waitFor(() => {
					const dropdown = container.querySelector(
						'[data-testid="station-listbox"]',
					);
					expect(dropdown).toBeInTheDocument();
				});

				const stationOption = await findByText("Helsinki (HKI)");
				fireEvent.click(stationOption);
			}

			// Wait for destinations to load
			await waitFor(() => {
				expect(fetchTrainsLeavingFromStation).toHaveBeenCalledWith("HKI");
			});

			// Select destination station
			const toInput =
				getByText("Mihin").nextElementSibling?.querySelector("input");
			if (toInput) {
				fireEvent.focus(toInput);
				fireEvent.input(toInput, { target: { value: "Tampere" } });

				await waitFor(() => {
					const dropdown = container.querySelector(
						'[data-testid="station-listbox"]',
					);
					expect(dropdown).toBeInTheDocument();
				});

				const destinationOption = await findByText("Tampere (TPE)");
				fireEvent.click(destinationOption);
			}

			// Wait for URL to be updated with both stations
			await waitFor(() => {
				expect(window.history.pushState).toHaveBeenCalledWith(
					{},
					"",
					"/hki/tpe/",
				);
			});
		});

		it("shows the page's own route info only while that route is selected", async () => {
			setUrl("/hki/");
			render(
				<StationManager
					stations={mockStations}
					initialFromStation="HKI"
					routeInfo={{
						route: null,
						station: {
							destinations: 2,
							lines: ["R"],
							firstDeparture: "05.00",
							lastDeparture: "23.00",
						},
						lines: ["R"],
						hasReverse: false,
						place: { zone: "A", address: "Kaivokatu 1" },
						ticket: null,
					}}
				/>,
			);

			expect(
				screen.getByRole("button", { name: /stationInfo/ }),
			).toBeInTheDocument();

			// The figures were built for HKI, so they must not describe Tampere
			setUrl("/tpe/");
			fireEvent(window, new PopStateEvent("popstate"));

			await waitFor(() => {
				expect(
					screen.queryByRole("button", { name: /stationInfo/ }),
				).not.toBeInTheDocument();
			});
		});

		it("shows route info for the last route restored on the home page", async () => {
			setUrl("/");
			localStorageMock.setItem("selectedOrigin", "HKI");
			localStorageMock.setItem("selectedDestination", "TPE");
			(fetchRouteInfo as Mock<typeof fetchRouteInfo>).mockResolvedValue({
				route: {
					trainsPerDay: 40,
					firstDeparture: "05.00",
					lastDeparture: "23.00",
					medianDuration: 90,
					lines: ["R"],
					lineDurations: { R: 90 },
					daytimeGap: null,
				},
				station: null,
				lines: ["R"],
				hasReverse: true,
				place: null,
				ticket: { kind: "outsideHsl" },
			});

			render(<StationManager stations={mockStations} />);

			expect(
				await screen.findByRole("button", { name: /routeInfo/ }),
			).toBeInTheDocument();
			expect(fetchRouteInfo).toHaveBeenCalledWith("HKI", "TPE");
		});

		it("shows route info for a station picked without a page load", async () => {
			setUrl("/hki/");
			(fetchRouteInfo as Mock<typeof fetchRouteInfo>).mockImplementation(
				async (origin) =>
					origin === "TPE"
						? {
								route: null,
								station: {
									destinations: 5,
									lines: ["R"],
									firstDeparture: "05.00",
									lastDeparture: "23.00",
								},
								lines: ["R"],
								hasReverse: false,
								place: null,
								ticket: null,
							}
						: null,
			);
			render(
				<StationManager stations={mockStations} initialFromStation="HKI" />,
			);

			setUrl("/tpe/");
			fireEvent(window, new PopStateEvent("popstate"));

			expect(
				await screen.findByRole("button", { name: /stationInfo/ }),
			).toBeInTheDocument();
			expect(fetchRouteInfo).toHaveBeenCalledWith("TPE", null);
		});

		it("leaves the route info out for a pair with no direct train", () => {
			setUrl("/hki/tku/");
			render(
				<StationManager
					stations={mockStations}
					initialFromStation="HKI"
					initialToStation="TKU"
					routeInfo={{
						route: null,
						station: null,
						lines: [],
						hasReverse: false,
						place: null,
						ticket: null,
					}}
				/>,
			);

			expect(
				screen.queryByRole("button", { name: /routeInfo/ }),
			).not.toBeInTheDocument();
		});

		it("handles browser back button", async () => {
			render(<StationManager stations={mockStations} />);

			// Simulate back button (popstate event)
			setUrl("/hki/tpe/");
			fireEvent(window, new PopStateEvent("popstate"));

			await waitFor(() => {
				expect(localStorageMock.setItem).toHaveBeenCalledWith(
					"selectedOrigin",
					"HKI",
				);
				expect(localStorageMock.setItem).toHaveBeenCalledWith(
					"selectedDestination",
					"TPE",
				);
			});
		});

		it("does not update URL during PWA launch", async () => {
			// Set PWA launch parameters
			setUrl("/?source=pwa");

			// Mock document as hidden during PWA launch
			Object.defineProperty(document, "visibilityState", {
				value: "hidden",
				writable: true,
			});

			const { getByText, findByText, container } = render(
				<StationManager stations={mockStations} />,
			);

			// Select a station
			const fromInput =
				getByText("Mistä").nextElementSibling?.querySelector("input");
			if (fromInput) {
				fireEvent.focus(fromInput);
				fireEvent.input(fromInput, { target: { value: "Helsinki" } });

				await waitFor(() => {
					const dropdown = container.querySelector(
						'[data-testid="station-listbox"]',
					);
					expect(dropdown).toBeInTheDocument();
				});

				const stationOption = await findByText("Helsinki (HKI)");
				fireEvent.click(stationOption);
			}

			// URL should not be updated during PWA launch when document is hidden
			await waitFor(() => {
				expect(window.history.pushState).not.toHaveBeenCalled();
			});
		});
	});
});

// Custom test wrapper to force openList to 'from'
function StationManagerTestWrapper(props: Props) {
	const [openList, setOpenList] = useState<"from" | "to" | null>("from");
	return (
		<StationManager {...props} openList={openList} setOpenList={setOpenList} />
	);
}
