import { memo } from "preact/compat";
import { useMemo, useState } from "preact/hooks";
import { useAnnouncementArrival } from "@/hooks/useAnnouncementArrival";
import { useDepartureFade } from "@/hooks/useDepartureFade";
import { useLanguageChange } from "@/hooks/useLanguageChange";
import { useSwipeAction } from "@/hooks/useSwipeAction";
import { useTrackChange } from "@/hooks/useTrackChange";
import { useTrainFavorite } from "@/hooks/useTrainFavorite";
import type { Train } from "../types";
import { type BoardRowModel, isSameRow } from "../utils/boardRow";
import { getCurrentLanguage } from "../utils/language";
import type { ActiveMessage } from "../utils/passengerInfo";
import { getLocalizedStationName } from "../utils/stationNames";
import { formatDuration, formatTime } from "../utils/trainUtils";
import { t, tf } from "../utils/translations";
import { HeartIcon, WarningIcon } from "./BoardIcons";
import FlipText from "./FlipText";

/** Departure, line, destination, track and minutes left. */
export const BOARD_COLUMNS =
	"grid grid-cols-[44px_28px_minmax(0,1fr)_35px_52px] items-center gap-x-[5px] px-2.5 min-[360px]:grid-cols-[50px_32px_minmax(0,1fr)_34px_50px] min-[360px]:gap-x-[9px] min-[360px]:px-3.5 min-[390px]:gap-x-2.5";
export const ROUTE_ROW_HEIGHT = "min-h-[58px]";
export const STATION_ROW_HEIGHT = "min-h-[50px]";

export const FOCUS_RING =
	"focus-visible:outline-2 focus-visible:outline-board-ink cursor-pointer";

export interface RouteRowProps {
	row: BoardRowModel;
	train: Train;
	stationCode: string;
	destinationCode: string;
	/** Finnish name of `row.finalStop`. */
	finalStopName: string;
	/** The train's own announcements, most urgent first. */
	messages?: ActiveMessage[];
	isOpen: boolean;
	onToggle: (key: string) => void;
	/** Called once the departed row has faded out. */
	onDepart: (key: string) => void;
	/** Called when a departed train turns out not to have left after all. */
	onReappear: (key: string) => void;
	/** Finnish names of the route's stations, for the push alert title. */
	fromName?: string;
	toName?: string;
}

const hasSameMessages = (a: ActiveMessage[] = [], b: ActiveMessage[] = []) =>
	a.length === b.length &&
	a.every(
		(message, index) =>
			message.id === b[index].id && message.text === b[index].text,
	);

/**
 * True when a row need not be drawn again. The board builds new `row` and
 * `messages` objects every second, so those two are compared by content.
 */
export function areRowPropsEqual<
	Props extends Pick<RouteRowProps, "row" | "messages">,
>(a: Props, b: Props): boolean {
	const names = Object.keys({ ...a, ...b }) as (keyof Props)[];
	return names.every((name) => {
		if (name === "row") return isSameRow(a.row, b.row);
		if (name === "messages") return hasSameMessages(a.messages, b.messages);
		return a[name] === b[name];
	});
}

/** "Peruttu", "Myöhässä, 11.16", or "Myöhässä" when the delay is unknown. */
const disruptionText = (row: BoardRowModel): string | null => {
	if (row.cancelled) return t("cancelled");
	if (row.newTime) return `${t("unknownDelay")}, ${formatTime(row.newTime)}`;
	return row.unknownDelay ? t("unknownDelay") : null;
};

const formatMinutes = (minutes: number) =>
	formatDuration({ hours: Math.floor(minutes / 60), minutes: minutes % 60 });

/** "matka-aika 34 min, hidas", or null when the travel time is not known. */
const travelTimeText = ({
	durationMinutes,
	speed,
}: BoardRowModel): string | null => {
	if (durationMinutes === null) return null;
	const travelTime = tf("boardTravelTime", {
		duration: formatMinutes(durationMinutes),
	});
	if (speed === "normal") return travelTime;
	return `${travelTime}, ${t(speed === "fast" ? "boardFast" : "boardSlow")}`;
};

const lowerFirst = (text: string) =>
	text.charAt(0).toLowerCase() + text.slice(1);

/** Everything the row shows as one sentence, for screen readers. */
export function boardRowLabel(
	row: BoardRowModel,
	stationName: string,
	{
		previousTrack = null,
		hasMessages = false,
	}: { previousTrack?: string | null; hasMessages?: boolean } = {},
): string {
	const details = [
		`${t("departure")} ${formatTime(row.scheduledTime)}`,
		disruptionText(row),
		!row.cancelled && row.track && `${t("track")} ${row.track}`,
		!row.cancelled &&
			previousTrack !== null &&
			tf("boardTrackChanged", { from: previousTrack, to: row.track }),
		row.minutesLeft !== null &&
			`${t("boardLeavesIn")} ${row.minutesLeft} ${t("minutesShort")}`,
		!row.cancelled &&
			row.arrivalTime &&
			tf("boardArrives", { time: formatTime(row.arrivalTime) }),
		!row.cancelled && travelTimeText(row),
		hasMessages && t("passengerInfoTrainAnnouncements"),
	].filter((detail): detail is string => Boolean(detail));
	return [
		tf("lineHeading", { line: row.line }),
		stationName,
		...details.map(lowerFirst),
	].join(", ");
}

const PULSE_MS = 4000;

/** Tints the row in a slow pulse, in step with every other row that has one. */
const LeavingSoonPulse = ({ isFavorite }: { isFavorite: boolean }) => {
	// Set once: a new delay would make a running pulse jump
	const [delay] = useState(() => `-${Date.now() % PULSE_MS}ms`);
	return (
		<span
			class={`absolute inset-y-0 right-0 -z-10 animate-leaving-soon bg-board-pulse opacity-0 ${
				// Leaves the bar on the edge of a favorite in view
				isFavorite ? "left-1" : "left-0"
			}`}
			style={{ animationDelay: delay }}
		/>
	);
};

const SPEED_COLOURS: Record<BoardRowModel["speed"], string> = {
	fast: "text-board-good",
	slow: "text-board-bad",
	normal: "",
};

/**
 * The five columns of one train, on the route board and the station board.
 * Only draws: the board puts a labelled button or link around or over it.
 */
export function BoardRowCells({
	row,
	finalStopName,
	previousTrack,
	isFavorite,
	hasMessages,
	justArrived = false,
}: {
	row: BoardRowModel;
	/** Finnish name of `row.finalStop`. */
	finalStopName: string;
	/** The track before a track change. */
	previousTrack: string | null;
	isFavorite: boolean;
	hasMessages: boolean;
	/** Pulse the warning icon because an announcement just went live. */
	justArrived?: boolean;
}) {
	const { cancelled } = row;
	const struck = "text-board-dim line-through";
	const arrivalTime = cancelled ? null : row.arrivalTime;
	const durationMinutes = cancelled ? null : row.durationMinutes;
	const isLateByUnknown = row.unknownDelay && !cancelled;
	const hasSecondLine =
		hasMessages || isFavorite || isLateByUnknown || arrivalTime !== null;

	return (
		<div
			class={`${BOARD_COLUMNS} relative isolate py-1.5 text-[15px] leading-[1.2] text-board-ink tabular-nums min-[360px]:text-[17px]`}
			aria-hidden="true"
		>
			{row.leavingSoon && <LeavingSoonPulse isFavorite={isFavorite} />}
			<span>
				{row.newTime && (
					<span class="block text-[13px] text-board-dim line-through">
						{formatTime(row.scheduledTime)}
					</span>
				)}
				{/* The same element before and after a delay, so the change flips */}
				<span
					class={
						cancelled ? struck : row.newTime ? "text-board-warn" : undefined
					}
				>
					<FlipText text={formatTime(row.newTime ?? row.scheduledTime)} />
				</span>
			</span>

			<span
				class={`grid h-7 place-items-center rounded-md text-base min-[360px]:h-8 ${
					cancelled ? "bg-board-line text-board-dim" : "bg-primary text-white"
				}`}
			>
				{row.line}
			</span>

			<span>
				<span
					class={`block hyphens-auto wrap-anywhere ${cancelled ? struck : ""}`}
				>
					{getLocalizedStationName(finalStopName, row.finalStop)}
				</span>
				{hasSecondLine && (
					// The smaller text keeps arrival and travel time on one line on a
					// phone 360 px wide
					<span class="mt-0.5 flex flex-wrap items-center gap-x-1 text-xs text-board-dim min-[390px]:text-[13px]">
						{hasMessages && (
							<WarningIcon
								class={`h-3.5 w-3.5 rounded-full ${justArrived ? "animate-announcement-arrive" : ""}`}
								testId="announcement-icon"
							/>
						)}
						{isFavorite && (
							<HeartIcon class="h-3.5 w-3.5 shrink-0" testId="favorite-heart" />
						)}
						{isLateByUnknown && (
							<span class="text-board-warn">{t("unknownDelay")}</span>
						)}
						{arrivalTime && (
							// A new language is not a change to the train, so it must not flip
							<span key={getCurrentLanguage()} class="whitespace-nowrap">
								<FlipText
									text={tf("boardArrives", { time: formatTime(arrivalTime) })}
								/>
								{durationMinutes !== null && " ·"}
							</span>
						)}
						{durationMinutes !== null && (
							<span class={`whitespace-nowrap ${SPEED_COLOURS[row.speed]}`}>
								<FlipText text={formatMinutes(durationMinutes)} />
							</span>
						)}
					</span>
				)}
			</span>

			{cancelled ? (
				<span class="col-span-2 text-right text-board-bad">
					{t("cancelled")}
				</span>
			) : (
				<>
					{/* A chip's negative margin equals its padding, so numbers share one
					    right edge with and without a chip */}
					<span class="text-right">
						<span
							class={
								previousTrack !== null
									? "-mr-[7px] rounded-[5px] bg-board-warn px-[7px] py-[3px] text-board-on-warn"
									: undefined
							}
						>
							<FlipText text={row.track} />
						</span>
					</span>
					<span class="whitespace-nowrap text-right">
						{row.minutesLeft !== null && (
							<span
								class={
									row.leavingSoon
										? "-mr-1.5 rounded-md bg-primary px-1.5 py-[5px] text-white"
										: undefined
								}
							>
								{/* The font's digits differ in width. With room for the widest
								    one, the chip has the same size from 5 minutes to 0. */}
								<span class="inline-block min-w-[0.75em] text-center">
									<FlipText text={String(row.minutesLeft)} />
								</span>{" "}
								<small class="text-xs">{t("minutesShort")}</small>
							</span>
						)}
					</span>
				</>
			)}
		</div>
	);
}

/** The heart that shows beside a row while it is being swiped. */
const SwipeReveal = ({
	side,
	isShown,
	isFavorite,
}: {
	side: "left" | "right";
	isShown: boolean;
	isFavorite: boolean;
}) => (
	<div
		class={`absolute inset-y-0 flex w-16 items-center justify-center transition-opacity duration-150 ${
			side === "left" ? "left-0" : "right-0"
		} ${
			isFavorite
				? "bg-gray-400 dark:bg-gray-600"
				: "bg-pink-500 dark:bg-pink-600"
		} ${isShown ? "opacity-100" : "opacity-0"}`}
		aria-hidden="true"
	>
		<HeartIcon class="h-6 w-6 text-white" outlined={isFavorite} />
	</div>
);

/** What an opened row shows under its columns. */
const RowDetails = ({
	id,
	row,
	previousTrack,
	messages,
	isFavorite,
	onFavorite,
}: {
	id: string;
	row: BoardRowModel;
	previousTrack: string | null;
	messages: ActiveMessage[];
	isFavorite: boolean;
	onFavorite: () => void;
}) => {
	const travelDetails = row.cancelled
		? ""
		: [
				row.arrivalTrack && `${t("arrivalTrack")} ${row.arrivalTrack}`,
				travelTimeText(row),
			]
				.filter(Boolean)
				.join(" · ");

	return (
		<div
			id={id}
			class="pt-1 pr-2.5 pb-3 pl-[59px] text-sm leading-normal text-board-ink min-[360px]:pr-3.5 min-[360px]:pl-[73px] min-[390px]:pl-[74px]"
		>
			{previousTrack !== null && !row.cancelled && (
				<p>{tf("boardTrackChanged", { from: previousTrack, to: row.track })}</p>
			)}
			{travelDetails && <p class="first-letter:uppercase">{travelDetails}</p>}
			{messages.length > 0 && (
				<ul
					class="space-y-1 py-1"
					aria-label={t("passengerInfoTrainAnnouncements")}
				>
					{messages.map((message) => (
						<li key={message.id} class="flex gap-1.5 leading-snug">
							<WarningIcon class="mt-0.5 h-4 w-4" />
							<span class="min-w-0 wrap-anywhere">{message.text}</span>
						</li>
					))}
				</ul>
			)}
			{/* 28 px tall; `after` grows the tap area to 44 px */}
			<button
				type="button"
				class={`relative mt-1.5 inline-flex h-7 items-center gap-1.5 rounded-md bg-primary px-2.5 text-[13px] text-white after:absolute after:inset-x-0 after:-inset-y-2 focus-visible:outline-offset-2 ${FOCUS_RING}`}
				onClick={onFavorite}
			>
				<HeartIcon class="h-3.5 w-3.5" outlined={isFavorite} />
				{t(isFavorite ? "unfavorite" : "favorite")}
			</button>
		</div>
	);
};

/** One train on the route board. Tap to open, swipe or tap the line to favorite. */
export const BoardRow = memo(function BoardRow({
	row,
	train,
	stationCode,
	destinationCode,
	finalStopName,
	messages = [],
	isOpen,
	onToggle,
	onDepart,
	onReappear,
	fromName,
	toName,
}: RouteRowProps) {
	useLanguageChange();

	// A favorite only has to be checked again when there is new data
	const now = useMemo(() => new Date(), [train]);
	const { isFavorite, toggleFavorite } = useTrainFavorite({
		train,
		stationCode,
		destinationCode,
		now,
		fromName,
		toName,
	});
	const { previousTrack } = useTrackChange({
		journeyKey: `${train.trainNumber}-${stationCode}-${row.scheduledTime}`,
		track: row.track,
		version: train.version,
		line: row.line,
		isFavorite,
	});
	const { justArrived } = useAnnouncementArrival({
		train,
		stationCode,
		messages,
		isFavorite,
	});
	const { hasDeparted, isFading, onTransitionEnd } = useDepartureFade({
		departed: row.departed,
		onDepart: () => onDepart(row.key),
		onReappear: () => onReappear(row.key),
	});
	const swipe = useSwipeAction(toggleFavorite);

	const hasMessages = messages.length > 0;
	const detailsId = `board-row-${row.key}`;
	const trainName = `${row.line} ${formatTime(row.scheduledTime)}`;
	const disruption = disruptionText(row);
	const stationName = getLocalizedStationName(finalStopName, row.finalStop);
	const background = isFavorite
		? "bg-board-fav shadow-[inset_4px_0_0_var(--color-board-fav-bar)]"
		: isOpen
			? "bg-board-open"
			: "bg-board";

	return (
		<li
			data-journey-key={row.key}
			data-train-number={train.trainNumber}
			class={`relative border-t border-board-line transition-[opacity,transform,filter] duration-700 ease-in-out ${
				hasDeparted ? "opacity-50 grayscale" : ""
			}`}
			style={{
				// Slides out to the right while fading, like a train leaving
				opacity: isFading ? 0 : undefined,
				transform: isFading ? "translateX(2rem)" : undefined,
			}}
			onTransitionEnd={onTransitionEnd}
		>
			<div class="relative overflow-hidden">
				<SwipeReveal
					side="left"
					isShown={swipe.direction === "right"}
					isFavorite={isFavorite}
				/>
				<SwipeReveal
					side="right"
					isShown={swipe.direction === "left"}
					isFavorite={isFavorite}
				/>
				<div
					class={`relative ${background} ${
						swipe.isSettling ? "transition-transform duration-300 ease-out" : ""
					}`}
					style={{
						transform:
							swipe.offset !== 0 || swipe.isSettling
								? `translateX(${swipe.offset}px)`
								: undefined,
						WebkitTouchCallout: "none",
						WebkitTapHighlightColor: "transparent",
					}}
					{...swipe.handlers}
				>
					<div class={`relative grid select-none ${ROUTE_ROW_HEIGHT}`}>
						<BoardRowCells
							row={row}
							finalStopName={finalStopName}
							previousTrack={previousTrack}
							isFavorite={isFavorite}
							hasMessages={hasMessages}
							justArrived={justArrived}
						/>
						<button
							type="button"
							class={`absolute inset-0 focus-visible:-outline-offset-2 ${FOCUS_RING}`}
							aria-label={boardRowLabel(row, stationName, {
								previousTrack,
								hasMessages,
							})}
							aria-expanded={isOpen}
							aria-controls={detailsId}
							onClick={() => onToggle(row.key)}
						/>
						{/* The same columns again, to put the tap area over the line badge */}
						<div
							class={`${BOARD_COLUMNS} pointer-events-none absolute inset-0`}
						>
							<button
								type="button"
								class={`pointer-events-auto col-start-2 size-11 justify-self-center rounded-lg ${FOCUS_RING}`}
								aria-label={t(isFavorite ? "unfavorite" : "favorite")}
								onClick={toggleFavorite}
							/>
						</div>
					</div>
					{isOpen && (
						<RowDetails
							id={detailsId}
							row={row}
							previousTrack={previousTrack}
							messages={messages}
							isFavorite={isFavorite}
							onFavorite={toggleFavorite}
						/>
					)}
				</div>
			</div>
			{/* Always rendered, so a screen reader notices when a text is added. Not
			    atomic, so that a new time does not repeat the announcement. Says
			    nothing about leaving soon, or every train would speak up in turn. */}
			<div role="status" aria-live="polite" aria-atomic="false" class="sr-only">
				<p>{disruption && `${trainName}: ${disruption}`}</p>
				<p>
					{hasMessages &&
						`${t("passengerInfoTrainAnnouncements")}, ${trainName}: ${messages[0].text}`}
				</p>
			</div>
		</li>
	);
}, areRowPropsEqual);
