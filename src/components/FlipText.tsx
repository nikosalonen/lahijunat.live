import { useState } from "preact/hooks";

/** Text whose changed characters flip into place once. */
export default function FlipText({ text }: { text: string }) {
	// The text as it was before the flip that is running now, if any
	const [settledText, setSettledText] = useState(text);

	// Counted from the end, because the columns of numbers are right-aligned: in
	// "2" → "12" the 2 stays where it is
	const characters = [...text].map((character, index) => {
		const fromEnd = index - text.length;
		return {
			character,
			fromEnd,
			isNew: character !== settledText.at(fromEnd),
		};
	});
	const isFlipping = characters.some(({ isNew }) => isNew);

	// "12" → "2" has nothing to flip, so no animation end will settle it
	if (!isFlipping && settledText !== text) setSettledText(text);
	if (!isFlipping) return <span>{text}</span>;

	return (
		<span onAnimationEnd={() => setSettledText(text)}>
			{/* Screen readers would read split characters one by one, so the real
			    text stays whole and CSS draws the moving copy */}
			<span class="sr-only">{text}</span>
			<span aria-hidden="true">
				{characters.map(({ character, fromEnd, isNew }) => (
					<span
						key={`${fromEnd}${character}`}
						data-character={character}
						class={`before:content-[attr(data-character)] ${
							isNew ? "inline-block whitespace-pre animate-flip" : ""
						}`}
					/>
				))}
			</span>
		</span>
	);
}
