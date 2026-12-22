import { BOARD_COLUMNS, ROUTE_ROW_HEIGHT } from "./BoardRow";

const ROW_COUNT = 9;
const PLACEHOLDER = "rounded bg-board-line";

/** Empty rows, the size of real ones, while the first trains load. */
export default function BoardSkeleton() {
	return (
		<output class="block bg-board" aria-busy="true">
			{Array.from({ length: ROW_COUNT }, (_, index) => (
				<div
					key={`board-skeleton-row-${index}`}
					class={`${BOARD_COLUMNS} ${ROUTE_ROW_HEIGHT} animate-pulse border-t border-board-line`}
					aria-hidden="true"
				>
					<div class={`h-4 ${PLACEHOLDER}`} />
					<div class={`h-7 min-[360px]:h-8 ${PLACEHOLDER}`} />
					<div class="space-y-1.5">
						<div class={`h-4 w-24 ${PLACEHOLDER}`} />
						<div class={`h-3 w-20 ${PLACEHOLDER}`} />
					</div>
					<div class={`h-4 w-3 justify-self-end ${PLACEHOLDER}`} />
					<div class={`h-4 w-10 justify-self-end ${PLACEHOLDER}`} />
				</div>
			))}
		</output>
	);
}
