import { fireEvent, render } from "@testing-library/preact";
import { describe, expect, it } from "vitest";
import FlipText from "../FlipText";

const setup = (text: string) => {
	const { container, getByText, rerender } = render(<FlipText text={text} />);
	return {
		container,
		getByText,
		show: (next: string) => rerender(<FlipText text={next} />),
		flipping: () => [...container.querySelectorAll(".animate-flip")],
		flippingText: () =>
			[...container.querySelectorAll(".animate-flip")]
				.map((character) => character.getAttribute("data-character"))
				.join(""),
	};
};

describe("FlipText", () => {
	it("no animation at first", () => {
		const { container, flipping } = setup("11.10");

		expect(flipping()).toHaveLength(0);
		expect(container).toHaveTextContent(/^11\.10$/);
	});

	it("11.10 → 11.16 animates only the last character", () => {
		const { show, flippingText } = setup("11.10");

		show("11.16");

		expect(flippingText()).toBe("6");
	});

	it.each([
		["9", "10", "10"],
		["10", "9", "9"],
		["2", "12", "1"],
		["12", "2", ""],
	])("%s → %s animates only what is new in its place", (from, to, expected) => {
		const { show, flippingText } = setup(from);

		show(to);

		expect(flippingText()).toBe(expected);
	});

	it("does not start again when the same text is drawn again", () => {
		const { show, flipping } = setup("11.10");
		show("11.16");
		const [character] = flipping();

		show("11.16");

		expect(flipping()).toEqual([character]);
	});

	it("animates once, then goes back to plain text", () => {
		const { container, show, flipping } = setup("11.10");
		show("11.16");

		fireEvent.animationEnd(flipping()[0]);

		expect(flipping()).toHaveLength(0);
		expect(container).toHaveTextContent(/^11\.16$/);
	});

	it("keeps the whole text readable while characters flip", () => {
		const { container, getByText, show } = setup("11.10");

		show("11.16");

		expect(getByText("11.16").closest("[aria-hidden]")).toBeNull();
		expect(container).toHaveTextContent(/^11\.16$/);
	});
});
