import { createRequire } from "node:module";
import { describe, expect, it } from "vitest";

interface Rule {
	urlPattern: (context: { url: URL; request: unknown }) => boolean;
	options: { cacheName: string };
}

const require = createRequire(import.meta.url);
const { runtimeCaching } = require("../../workbox-config.cjs") as {
	runtimeCaching: Rule[];
};

// What a plain fetch() call looks like to the service worker
const request = { mode: "cors", destination: "" };
const LIVE_TRAINS =
	"https://rata.digitraffic.fi/api/v1/live-trains/station/HKI/KE";

const apiRule = runtimeCaching.find(
	(rule) => rule.options.cacheName === "api-digitraffic",
);
const matches = (url: string) =>
	apiRule?.urlPattern({ url: new URL(url), request });

describe("service worker caching", () => {
	it("leaves live trains to the app, which tracks their age", () => {
		expect(matches(LIVE_TRAINS)).toBe(false);
		for (const rule of runtimeCaching) {
			expect(rule.urlPattern({ url: new URL(LIVE_TRAINS), request })).toBe(
				false,
			);
		}
	});

	it("still caches the other Digitraffic answers", () => {
		expect(
			matches("https://rata.digitraffic.fi/api/v1/metadata/stations"),
		).toBe(true);
		expect(
			matches(
				"https://rata.digitraffic.fi/api/v1/passenger-information/active",
			),
		).toBe(true);
	});
});
