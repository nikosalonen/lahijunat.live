/** @format */

import { act, cleanup, render } from "@testing-library/preact";
import { type ComponentChild, hydrate, render as renderInto } from "preact";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import LineBadge from "@/components/LineBadge";
import NotFoundPage from "@/components/NotFoundPage";
import RouteInfo from "@/components/RouteInfo";
import ShareButton from "@/components/ShareButton";
import StationIndex from "@/components/StationIndex";
import StationLinks from "@/components/StationLinks";
import StationManager from "@/components/StationManager";
import type { Station } from "@/types";

const helsinki: Station = {
	name: "Helsinki",
	shortCode: "HKI",
	location: { latitude: 60.17, longitude: 24.94 },
};
const tikkurila: Station = {
	name: "Tikkurila",
	shortCode: "TKL",
	location: { latitude: 60.29, longitude: 25.04 },
};
const stations = [helsinki, tikkurila];

/** The texts that a page keeps in attributes, in the order of the page. */
const attributeTexts = (container: Element) =>
	[...container.querySelectorAll("*")].flatMap((element) =>
		["aria-label", "placeholder", "data-tip"].flatMap(
			(name) => element.getAttribute(name) ?? [],
		),
	);

/** The labels after Preact has taken over HTML that was built in Finnish. */
const textsOfBuiltPage = (ui: ComponentChild, language: string) => {
	const container = document.createElement("div");
	container.innerHTML = render(ui).container.innerHTML;
	cleanup();
	document.body.append(container);
	localStorage.setItem("lang", language);
	act(() => hydrate(ui, container));

	const texts = attributeTexts(container);
	act(() => renderInto(null, container));
	container.remove();
	return texts;
};

describe("a built page in the reader's language", () => {
	beforeEach(() => {
		// The board's label has the time in it
		vi.useFakeTimers({ toFake: ["Date"] });
		// The trains and the station's facts never arrive
		vi.stubGlobal(
			"fetch",
			vi.fn(() => new Promise(() => {})),
		);
	});

	afterEach(() => {
		vi.useRealTimers();
		vi.unstubAllGlobals();
		localStorage.clear();
	});

	it.each([
		[
			"StationManager",
			<StationManager
				stations={stations}
				initialFromStation="HKI"
				initialToStation="TKL"
			/>,
			"Select a station...",
		],
		["LineBadge", <LineBadge line="K" />, "K train"],
		[
			"RouteInfo",
			<RouteInfo from={helsinki} lines={["D", "K", "P", "R", "T", "Z"]} />,
			"Show all lines",
		],
		["ShareButton", <ShareButton />, "Share"],
		[
			"StationIndex",
			<StationIndex stations={stations} lines={{ HKI: ["K"] }} popular={[]} />,
			"Filter stations…",
		],
		[
			"StationLinks",
			<StationLinks
				stations={stations}
				codes={["HKI", "TKL"]}
				titleKey="allStations"
			/>,
			"All stations",
		],
		["NotFoundPage", <NotFoundPage />, "Page not found"],
	])("%s translates its labels too", (_, ui, example) => {
		const texts = textsOfBuiltPage(ui, "en");

		expect(texts).toContain(example);
		expect(texts).toEqual(attributeTexts(render(ui).container));
	});
});
