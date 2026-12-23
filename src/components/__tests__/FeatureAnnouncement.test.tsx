import { act, fireEvent, render, screen } from "@testing-library/preact";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { version } from "../../../package.json";
import { featureAnnouncementConfig } from "../../config/featureAnnouncement";
import { translations } from "../../utils/translations";
import FeatureAnnouncement from "../FeatureAnnouncement";

const show = () => {
	const view = render(<FeatureAnnouncement />);
	act(() => {
		vi.advanceTimersByTime(featureAnnouncementConfig.showDelay);
	});
	return view;
};

beforeEach(() => {
	localStorage.clear();
	vi.useFakeTimers();
});

afterEach(() => {
	vi.useRealTimers();
});

describe("the news card", () => {
	it("names the version, without the patch number", () => {
		show();
		const [major, minor] = version.split(".");
		expect(screen.getByRole("heading")).toHaveTextContent(
			new RegExp(`^Uutta versiossa ${major}\\.${minor}$`),
		);
	});

	it.each(["fi", "en", "sv"] as const)("has every text in %s", (language) => {
		for (const { translationKey } of featureAnnouncementConfig.features) {
			expect(translations[language]).toHaveProperty(translationKey);
		}
	});

	it("stays away once closed", () => {
		const { unmount } = show();
		fireEvent.click(screen.getByRole("button", { name: "Selvä!" }));
		expect(screen.queryByRole("heading")).not.toBeInTheDocument();

		unmount();
		show();
		expect(screen.queryByRole("heading")).not.toBeInTheDocument();
	});
});
