import type { ComponentChildren } from "preact";
import type { useLiveTrains } from "../hooks/useLiveTrains";
import { hapticLight } from "../utils/haptics";
import type { ActiveMessage } from "../utils/passengerInfo";
import { formatTime } from "../utils/trainUtils";
import { t, tf } from "../utils/translations";
import { BOARD_COLUMNS } from "./BoardRow";
import BoardSkeleton from "./BoardSkeleton";
import ErrorState from "./ErrorState";
import PassengerInfoBanner from "./PassengerInfoBanner";

interface Props {
	live: ReturnType<typeof useLiveTrains>;
	/** Announcements about the whole board. */
	notices: ActiveMessage[];
	hasMore: boolean;
	onShowMore: () => void;
	/** True while the rows asked for with "show more" are on their way. */
	isLoadingMore?: boolean;
	/** How many slow trains the reader has chosen not to see. */
	hiddenSlowCount?: number;
	/** Not the same as having trains: they include ones that have left. */
	hasRows: boolean;
	/** Shown when no train runs. */
	emptyText: string;
	/** Whether the placeholder rows have a line under the destination. */
	hasSecondLine?: boolean;
	/** The rows, each an `<li>`. */
	children: ComponentChildren;
}

/** Everything around the rows of a departure board. */
export default function BoardFrame({
	live,
	notices,
	hasMore,
	onShowMore,
	isLoadingMore,
	hiddenSlowCount = 0,
	hasRows,
	emptyText,
	hasSecondLine,
	children,
}: Props) {
	const oldDataTime =
		live.isOld && live.fetchedAt !== null
			? formatTime(new Date(live.fetchedAt).toISOString())
			: null;
	const lacksRows = live.status === "ready" && !live.isOld && !hasRows;
	const isEmpty = lacksRows && live.isRecent && hiddenSlowCount === 0;
	// Once the trains of an older answer have left, only a new one can tell
	// whether more are coming
	const isLoading = live.status === "loading" || (lacksRows && !live.isRecent);

	const refreshByHand = () => {
		hapticLight();
		void live.refresh();
	};

	const board = (
		<section class="bg-board text-board-ink">
			{/* Hidden, but it lets screen reader users jump past the station picker
			    straight to the departures */}
			<h2 class="sr-only">{t("departingTrains")}</h2>

			{/* Always rendered, so a screen reader notices when the text is added */}
			<div role="status" data-testid="old-data">
				{oldDataTime && (
					<p class="border-b border-board-line px-2.5 py-2.5 text-sm leading-snug text-board-warn min-[360px]:px-3.5">
						{tf("boardOldData", { time: oldDataTime })}
					</p>
				)}
			</div>
			{/* Its tap area reaches 5 px up over the empty edge of the header. For
			    keyboards and screen readers, the button below does the same. */}
			{!oldDataTime && (
				<div
					class="relative h-[3px] cursor-pointer touch-manipulation bg-board-line after:absolute after:inset-x-0 after:-top-[5px] after:bottom-0"
					aria-hidden="true"
					data-testid="refresh-bar"
					onClick={refreshByHand}
				>
					<div
						// A new element starts the animation over
						key={live.refreshStartedAt}
						class="h-full origin-left animate-refresh-bar bg-board-fav-bar"
						style={{ animationDuration: `${live.intervalMs}ms` }}
					/>
				</div>
			)}

			<div class="peer">
				<PassengerInfoBanner messages={notices} />
			</div>

			{/* A tap here refreshes. Right under the refresh bar, the two tap areas
			    together are 44 px high. Under a notice or the old-data line, this one
			    is 44 px high by itself. */}
			<div class={`relative h-11 ${oldDataTime ? "" : "peer-empty:h-9"}`}>
				{/* Each row tells screen readers what its numbers are */}
				<div
					class={`${BOARD_COLUMNS} h-full text-xs text-board-dim`}
					aria-hidden="true"
				>
					<span>{t("boardDeparts")}</span>
					<span class="col-start-3">{t("boardDestination")}</span>
					<span class="text-right">{t("track")}</span>
					<span class="text-right">{t("boardLeavesIn")}</span>
				</div>
				<button
					type="button"
					class="absolute inset-0 cursor-pointer touch-manipulation focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-board-ink"
					onClick={refreshByHand}
				>
					<span class="sr-only">{t("tapToRefresh")}</span>
				</button>
			</div>

			{isLoading ? (
				<BoardSkeleton hasSecondLine={hasSecondLine} />
			) : (
				<ol>{children}</ol>
			)}

			{hiddenSlowCount > 0 && (
				<p class="border-t border-board-line px-2.5 py-3 text-sm text-board-dim min-[360px]:px-3.5">
					{tf("boardSlowHidden", { count: hiddenSlowCount })}
				</p>
			)}
			{hasMore && !isLoading && (
				<div class="border-t border-board-line p-3 text-center">
					<button
						type="button"
						class="relative min-h-11 cursor-pointer rounded-lg bg-primary px-6 text-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-board-ink aria-disabled:cursor-default"
						// Not `disabled`, which would take the focus away
						aria-disabled={isLoadingMore}
						onClick={() => {
							if (isLoadingMore) return;
							hapticLight();
							onShowMore();
						}}
					>
						{/* Still there while loading, for the size and the name */}
						<span class={isLoadingMore ? "opacity-0" : undefined}>
							{t("showMore")}
						</span>
						{isLoadingMore && (
							<span class="absolute inset-0 grid place-items-center">
								<span class="loading loading-spinner" aria-hidden="true" />
							</span>
						)}
					</button>
				</div>
			)}
		</section>
	);

	return (
		<>
			{live.error ? (
				<ErrorState
					type={live.error.type}
					message={live.error.message}
					serviceStatus={live.error.serviceStatus}
					onRetry={live.refresh}
					className="flex min-h-[300px] items-center justify-center"
				/>
			) : (
				board
			)}
			{/* Always rendered, so a screen reader notices when the text is added */}
			<p
				role="status"
				data-testid="no-trains"
				class={
					isEmpty ? "bg-board px-4 py-10 text-center text-board-dim" : undefined
				}
			>
				{isEmpty && emptyText}
			</p>
		</>
	);
}
