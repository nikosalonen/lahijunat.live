// @vitest-environment node
import { readFileSync } from "node:fs";
import { expect, it } from "vitest";

const css = readFileSync(
	new URL("../styles/global.css", import.meta.url),
	"utf8",
);

// jsdom has no layout, so only the rule itself can be checked. With `hidden`,
// the station bar scrolls away with the page.
it("the body hides sideways overflow without stopping the station bar from sticking", () => {
	const body = css.match(/^body \{[^}]*\}/m)?.[0];
	expect(body).toContain("overflow-x: clip;");
});
