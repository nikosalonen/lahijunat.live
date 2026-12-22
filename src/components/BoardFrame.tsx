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
	/** How many slow trains the reader has chosen not to see. */
	hiddenSlowCount?: number;
	/** Not the same as having trains: they include ones that have left. */
	hasRows: boolean;
	/** The rows, each an `<li>`. */
	children: ComponentChildren;
}

/** Everything around the rows of a departure board. */
export default function BoardFrame({
	live,
	notices,
	hasMore,
	onShowMore,
	hiddenSlowCount = 0,
	hasRows,
	children,
}: Props) {
	if (live.error) {
		return (
			<ErrorState
				type={live.error.type}
				message={live.error.message}
				serviceStatus={live.error.serviceStatus}
				onRetry={live.refresh}
				className="flex min-h-[300px] items-center justify-center"
			/>
		);
	}

	const oldDataTime =
		live.isOld && live.fetchedAt !== null
			? formatTime(new Date(live.fetchedAt).toISOString())
			: null;
	const lacksRows = live.status === "ready" && !live.isOld && !hasRows;
	// Once the trains of an older answer have left, only a new one can tell
	// whether more are coming
	const isLoading = live.status === "loading" || (lacksRows && !live.isRecent);

	return (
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
			{!oldDataTime && (
				<div
					class="h-[3px] bg-board-line"
					aria-hidden="true"
					data-testid="refresh-bar"
				>
					<div
						// A new element starts the animation over
						key={live.refreshStartedAt}
						class="h-full origin-left animate-refresh-bar bg-board-fav-bar"
						style={{ animationDuration: `${live.intervalMs}ms` }}
					/>
				</div>
			)}

			<PassengerInfoBanner messages={notices} />

			{/* Each row tells screen readers what its numbers are */}
			<div
				class={`${BOARD_COLUMNS} h-7 text-xs text-board-dim`}
				aria-hidden="true"
			>
				<span>{t("boardDeparts")}</span>
				<span class="col-start-3">{t("boardDestination")}</span>
				<span class="text-right">{t("track")}</span>
				<span class="text-right">{t("boardLeavesIn")}</span>
			</div>

			{isLoading ? <BoardSkeleton /> : <ol>{children}</ol>}

			{hiddenSlowCount > 0 && (
				<p class="border-t border-board-line px-2.5 py-3 text-sm text-board-dim min-[360px]:px-3.5">
					{tf("boardSlowHidden", { count: hiddenSlowCount })}
				</p>
			)}
			{hasMore && !isLoading && (
				<div class="border-t border-board-line p-3 text-center">
					<button
						type="button"
						class="min-h-11 cursor-pointer rounded-lg bg-primary px-6 text-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-board-ink"
						onClick={() => {
							hapticLight();
							onShowMore();
						}}
					>
						{t("showMore")}
					</button>
				</div>
			)}
		</section>
	);
}
