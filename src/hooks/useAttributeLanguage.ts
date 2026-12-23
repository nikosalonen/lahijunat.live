import { useLayoutEffect, useState } from "preact/hooks";
import { getCurrentLanguage } from "../utils/language";

/**
 * The language for a text in an attribute, such as an aria-label or a
 * placeholder. Pass it to `t` or `tf`.
 *
 * The pages are built in Finnish. When Preact takes over a page, it corrects
 * the texts but leaves the attributes as they are. So the first render is in
 * Finnish here too, and the next one, before the reader sees the page, changes
 * them.
 */
export function useAttributeLanguage(): string {
	const [hasRendered, setHasRendered] = useState(false);
	useLayoutEffect(() => setHasRendered(true), []);
	return hasRendered ? getCurrentLanguage() : "fi";
}
