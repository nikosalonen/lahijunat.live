import { act, fireEvent, render, screen } from "@testing-library/preact";
import { render as renderWithoutEffects } from "preact";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import BoardClock from "../BoardClock";

// 10.59.30 in Helsinki
const start = new Date("2026-12-22T08:59:30.000Z");

const advance = (ms: number) =>
	act(async () => {
		await vi.advanceTimersByTimeAsync(ms);
	});

describe("BoardClock", () => {
	beforeEach(() => {
		vi.useFakeTimers({ now: start });
	});

	afterEach(() => {
		vi.useRealTimers();
	});

	it("shows --.-- on the server", () => {
		// The server never runs effects, and neither does this first draw
		const container = document.createElement("div");
		renderWithoutEffects(<BoardClock onRefresh={() => {}} />, container);

		expect(container).toHaveTextContent("--.--");
		expect(container.querySelector("button")).toHaveAccessibleName(
			"Päivitä napauttamalla",
		);

		renderWithoutEffects(null, container);
	});

	it("shows 10.59 then 11.00", async () => {
		render(<BoardClock onRefresh={() => {}} />);
		expect(screen.getByRole("button")).toHaveTextContent("10.59");

		await advance(29_000);
		expect(screen.getByRole("button")).toHaveTextContent("10.59");

		await advance(1_000);
		expect(screen.getByRole("button")).toHaveTextContent("11.00");

		await advance(60_000);
		expect(screen.getByRole("button")).toHaveTextContent("11.01");
	});

	it("shows the right time at once when the app comes back into view", async () => {
		render(<BoardClock onRefresh={() => {}} />);

		// A phone stops timers in the background, so only the clock moves on
		vi.setSystemTime(new Date("2026-12-22T09:20:00.000Z"));
		await act(async () => {
			document.dispatchEvent(new Event("visibilitychange"));
		});

		expect(screen.getByRole("button")).toHaveTextContent("11.20");
	});

	it("tells screen readers the time and what a tap does", () => {
		render(<BoardClock onRefresh={() => {}} />);

		expect(screen.getByRole("button")).toHaveAccessibleName(
			"10.59, Päivitä napauttamalla",
		);
	});

	it("refreshes on a tap", () => {
		const onRefresh = vi.fn();
		render(<BoardClock onRefresh={onRefresh} />);

		fireEvent.click(screen.getByRole("button"));

		expect(onRefresh).toHaveBeenCalledTimes(1);
	});
});
