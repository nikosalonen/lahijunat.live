import type { RefObject } from "preact";
import { t } from "../utils/translations";
import BoardClock from "./BoardClock";

interface Props {
	/** Small text above the title. Empty when the title says it all. */
	prefix: string;
	title: string;
	/** For moving the focus to the heading. */
	headingRef?: RefObject<HTMLHeadingElement | null>;
	isPickerOpen: boolean;
	onTogglePicker: () => void;
	/** Leave out when there is no board to refresh. */
	onRefresh?: () => void;
	/** Leave out when there is no route to turn around. */
	onSwap?: () => void;
	isSwapping: boolean;
	/** Degrees; grows by half a turn with each swap. */
	swapRotation: number;
}

/**
 * The purple bar above a board: what it shows, the time and the swap button.
 *
 * Pages are built in Finnish. Loading one corrects its texts to the reader's
 * language but not its attributes, so the buttons are named with hidden text
 * instead of `aria-label` and `data-tip`.
 */
export default function BoardHeader({
	prefix,
	title,
	headingRef,
	isPickerOpen,
	onTogglePicker,
	onRefresh,
	onSwap,
	isSwapping,
	swapRotation,
}: Props) {
	return (
		<div
			class={`flex items-center gap-2 bg-primary px-2.5 pb-2 text-white min-[360px]:px-3.5 sm:py-2 ${
				// Without a board right under it, all corners show
				onRefresh ? "sm:rounded-t-xl" : "sm:rounded-xl"
			}`}
		>
			<div class="relative flex min-h-11 min-w-0 flex-1 items-center">
				<h1
					ref={headingRef}
					tabIndex={-1}
					class="min-w-0 pr-[18px] outline-none text-[17px] leading-[1.2] wrap-anywhere min-[360px]:text-xl sm:pr-0 sm:text-2xl"
				>
					{prefix && (
						<>
							<small class="block text-xs">{prefix}</small>{" "}
						</>
					)}
					{title}
					{/* Takes no width, so it never wraps to a line of its own. The
					    heading's right padding is its room. */}
					<svg
						class={`-mr-[18px] ml-0.5 inline-block size-4 transition-transform duration-200 sm:hidden ${isPickerOpen ? "rotate-180" : ""}`}
						fill="none"
						stroke="currentColor"
						stroke-width="2.5"
						stroke-linecap="round"
						stroke-linejoin="round"
						viewBox="0 0 24 24"
						aria-hidden="true"
					>
						<path d="M19 9l-7 7-7-7" />
					</svg>
				</h1>
				{/* Over the heading, not around it: a heading inside a button is
				    lost to screen readers. The picker is always open from sm up. */}
				<button
					type="button"
					class="absolute inset-0 cursor-pointer touch-manipulation rounded-lg focus-visible:outline-2 focus-visible:outline-white sm:hidden"
					aria-expanded={isPickerOpen}
					aria-controls="station-selector"
					onClick={onTogglePicker}
				>
					<span class="sr-only">{`${t("selectStations")}: ${title}`}</span>
				</button>
			</div>

			{onRefresh && <BoardClock onRefresh={onRefresh} />}

			{onSwap && (
				<button
					type="button"
					class="relative grid size-11 shrink-0 cursor-pointer touch-manipulation select-none place-items-center rounded-lg bg-[#743a80] hover:bg-[#65326f] focus-visible:outline-2 focus-visible:outline-white disabled:cursor-not-allowed disabled:opacity-50 sm:tooltip"
					disabled={isSwapping}
					onClick={onSwap}
				>
					<span class="sr-only">{t("swapDirection")}</span>
					<span class="tooltip-content hidden sm:block" aria-hidden="true">
						{t("swapDirection")}
					</span>
					<svg
						class="size-6"
						style={{
							transform: `rotate(${swapRotation}deg)`,
							transition: "transform 300ms var(--ease-spring)",
						}}
						fill="none"
						stroke="currentColor"
						stroke-width="2"
						stroke-linecap="round"
						stroke-linejoin="round"
						viewBox="0 0 24 24"
						aria-hidden="true"
					>
						<path d="M8 7h12m0 0l-4-4m4 4l-4 4m0 6H4m0 0l4 4m-4-4l4-4" />
					</svg>
				</button>
			)}
		</div>
	);
}
