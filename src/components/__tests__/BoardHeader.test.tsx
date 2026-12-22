import { fireEvent, render, screen } from "@testing-library/preact";
import { describe, expect, it, vi } from "vitest";
import BoardHeader from "../BoardHeader";

const renderHeader = (
	props: Partial<Parameters<typeof BoardHeader>[0]> = {},
) => {
	const header = (changes = {}) => (
		<BoardHeader
			prefix="Lähijunat"
			title="Helsinki → Kerava"
			isPickerOpen={false}
			onTogglePicker={() => {}}
			onRefresh={() => {}}
			onSwap={() => {}}
			isSwapping={false}
			swapRotation={0}
			{...props}
			{...changes}
		/>
	);
	const view = render(header());
	return { ...view, update: (changes = {}) => view.rerender(header(changes)) };
};

const heading = () => screen.getByRole("heading", { level: 1 });
const pickerButton = () =>
	screen.getByRole("button", { name: /^Valitse asemat/ });
const swapButton = () =>
	screen.queryByRole("button", { name: "Vaihda suunta" });
const clock = () =>
	screen.queryByRole("button", { name: /Päivitä napauttamalla/ });

describe("BoardHeader", () => {
	it('h1 text is "Lähijunat Helsinki → Kerava"', () => {
		renderHeader();

		expect(heading().textContent).toBe("Lähijunat Helsinki → Kerava");
	});

	it("h1 text is the title alone without a prefix", () => {
		renderHeader({ prefix: "", title: "Lähtevät lähijunat" });

		expect(heading().textContent).toBe("Lähtevät lähijunat");
	});

	it("tells whether the picker is open and toggles it", () => {
		const onTogglePicker = vi.fn();
		const { update } = renderHeader({ onTogglePicker });

		expect(pickerButton()).toHaveAttribute("aria-controls", "station-selector");
		expect(pickerButton()).toHaveAttribute("aria-expanded", "false");

		fireEvent.click(pickerButton());
		expect(onTogglePicker).toHaveBeenCalledTimes(1);

		const arrow = heading().querySelector("svg");
		expect(arrow).not.toHaveClass("rotate-180");

		update({ isPickerOpen: true });
		expect(pickerButton()).toHaveAttribute("aria-expanded", "true");
		expect(arrow).toHaveClass("rotate-180");
	});

	it("swaps the direction, but not while a swap is running", () => {
		const onSwap = vi.fn();
		const { update } = renderHeader({ onSwap });

		fireEvent.click(swapButton() as HTMLElement);
		expect(onSwap).toHaveBeenCalledTimes(1);

		update({ isSwapping: true, swapRotation: 180 });
		expect(swapButton()).toBeDisabled();
		expect(swapButton()?.querySelector("svg")).toHaveStyle({
			transform: "rotate(180deg)",
		});
	});

	it("no swap button without onSwap", () => {
		renderHeader({ onSwap: undefined });

		expect(swapButton()).not.toBeInTheDocument();
		expect(clock()).toBeInTheDocument();
	});

	it("no clock without onRefresh", () => {
		renderHeader({ onRefresh: undefined });

		expect(clock()).not.toBeInTheDocument();
		expect(swapButton()).toBeInTheDocument();
	});
});
