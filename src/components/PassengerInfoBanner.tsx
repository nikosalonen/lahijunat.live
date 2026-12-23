/** @format */

import { useCallback, useEffect, useId, useState } from "preact/hooks";
import { startOfNextHelsinkiDay } from "../utils/helsinkiTime";
import type { ActiveMessage } from "../utils/passengerInfo";
import { t } from "../utils/translations";
import { WarningIcon } from "./BoardIcons";
import PassengerInfoCarousel from "./PassengerInfoCarousel";

interface Props {
	messages: ActiveMessage[];
}

const PREF_STORAGE_KEY = "passengerInfoPref";

const FOCUS_RING =
	"cursor-pointer focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-board-ink";
const CHOICE = `min-h-11 rounded-lg px-3 text-sm ${FOCUS_RING}`;

type PassengerInfoPref =
	{ mode: "never" } | { mode: "daily"; snoozedUntil: number };

function readPref(): PassengerInfoPref | null {
	if (typeof window === "undefined") return null;
	try {
		const raw = window.localStorage.getItem(PREF_STORAGE_KEY);
		if (!raw) return null;
		const parsed = JSON.parse(raw) as PassengerInfoPref | null;
		if (!parsed || typeof parsed !== "object") return null;
		if (parsed.mode === "never") return parsed;
		if (
			parsed.mode === "daily" &&
			typeof (parsed as { snoozedUntil?: unknown }).snoozedUntil === "number"
		) {
			return parsed;
		}
		return null;
	} catch {
		return null;
	}
}

function writePref(p: PassengerInfoPref): void {
	if (typeof window === "undefined") return;
	try {
		window.localStorage.setItem(PREF_STORAGE_KEY, JSON.stringify(p));
	} catch {
		// localStorage may be unavailable; preference is best-effort.
	}
}

function isSnoozed(pref: PassengerInfoPref | null, now: number): boolean {
	if (!pref) return false;
	if (pref.mode === "never") return true;
	return now < pref.snoozedUntil;
}

/**
 * The general passenger-information announcements above a board's rows. One
 * line when closed; opens to the message text (or a carousel when multiple are
 * active).
 *
 * Dismissal flow:
 * - First time the user clicks ×, an inline confirm row asks whether to
 *   show announcements again later. "Never" hides them permanently; "Hide
 *   for today" snoozes them until the next local midnight.
 * - On subsequent closes the previous choice is applied silently — for the
 *   "daily" mode, that means re-arming the until-midnight snooze without
 *   re-prompting. For "never" the banner never reappears in the first
 *   place, so there is nothing more to click.
 *
 * Choice persists in localStorage under `passengerInfoPref`.
 */
export default function PassengerInfoBanner({ messages }: Props) {
	const [expanded, setExpanded] = useState(false);
	const [pref, setPref] = useState<PassengerInfoPref | null>(() => readPref());
	const [promptOpen, setPromptOpen] = useState(false);
	const panelId = useId();

	const snoozed = isSnoozed(pref, Date.now());

	// Re-arm a render once the daily snooze expires while the page is open.
	useEffect(() => {
		if (pref?.mode !== "daily") return;
		const remaining = pref.snoozedUntil - Date.now();
		if (remaining <= 0) return;
		const handle = window.setTimeout(() => {
			setPref(readPref());
		}, remaining + 100);
		return () => window.clearTimeout(handle);
	}, [pref]);

	// Auto-collapse if message list empties.
	useEffect(() => {
		if (messages.length === 0 && expanded) setExpanded(false);
	}, [messages.length, expanded]);

	const onCloseClick = useCallback(() => {
		// No prior choice → ask once.
		if (!pref) {
			setPromptOpen(true);
			return;
		}
		// Returning user already chose. If they chose "daily" before, just
		// re-arm the 24h snooze silently. ("never" can't reach this branch
		// because the banner would not be visible.)
		if (pref.mode === "daily") {
			const next: PassengerInfoPref = {
				mode: "daily",
				snoozedUntil: startOfNextHelsinkiDay(Date.now()),
			};
			writePref(next);
			setPref(next);
			setExpanded(false);
		}
	}, [pref]);

	const chooseNever = useCallback(() => {
		const next: PassengerInfoPref = { mode: "never" };
		writePref(next);
		setPref(next);
		setPromptOpen(false);
		setExpanded(false);
	}, []);

	const chooseDaily = useCallback(() => {
		const next: PassengerInfoPref = {
			mode: "daily",
			snoozedUntil: startOfNextHelsinkiDay(Date.now()),
		};
		writePref(next);
		setPref(next);
		setPromptOpen(false);
		setExpanded(false);
	}, []);

	if (messages.length === 0) return null;
	if (snoozed && !promptOpen) return null;

	const count = messages.length;

	return (
		<section
			class="border-b border-board-line"
			aria-label={t("passengerInfoBannerTitle")}
		>
			<div class="flex items-center">
				<button
					type="button"
					class={`flex min-h-11 min-w-0 flex-1 items-center gap-2 pl-2.5 text-left text-sm text-board-warn min-[360px]:pl-3.5 ${FOCUS_RING}`}
					aria-expanded={expanded}
					aria-controls={panelId}
					onClick={() => setExpanded((v) => !v)}
				>
					<WarningIcon class="size-4" />
					<span class="min-w-0 truncate">
						{expanded ? t("passengerInfoBannerTitle") : messages[0].text}
					</span>
					{count > 1 && (
						<span class="shrink-0 rounded-full bg-board-warn px-1.5 text-xs leading-5 text-board-on-warn">
							{count}
						</span>
					)}
					<svg
						class={`ml-auto size-4 shrink-0 transition-transform ${expanded ? "rotate-180" : ""}`}
						viewBox="0 0 24 24"
						fill="none"
						stroke="currentColor"
						stroke-width="2"
						stroke-linecap="round"
						stroke-linejoin="round"
						aria-hidden="true"
					>
						<polyline points="6 9 12 15 18 9" />
					</svg>
					<span class="sr-only">
						{expanded ? t("passengerInfoCollapse") : t("passengerInfoExpand")}
					</span>
				</button>
				<button
					type="button"
					class={`flex size-11 shrink-0 items-center justify-center text-board-dim ${FOCUS_RING}`}
					aria-label={t("passengerInfoDismiss")}
					onClick={onCloseClick}
				>
					<svg
						class="size-4"
						viewBox="0 0 24 24"
						fill="none"
						stroke="currentColor"
						stroke-width="2"
						stroke-linecap="round"
						stroke-linejoin="round"
						aria-hidden="true"
					>
						<line x1="18" y1="6" x2="6" y2="18" />
						<line x1="6" y1="6" x2="18" y2="18" />
					</svg>
				</button>
			</div>
			{promptOpen && (
				<div
					class="border-t border-board-line bg-board-open px-2.5 py-3 min-[360px]:px-3.5"
					role="dialog"
					aria-label={t("passengerInfoConfirmPrompt")}
				>
					<p class="mb-2 text-sm">{t("passengerInfoConfirmPrompt")}</p>
					<div class="flex flex-wrap items-center gap-2">
						<button
							type="button"
							class={`${CHOICE} bg-board-warn text-board-on-warn`}
							onClick={chooseDaily}
						>
							{t("passengerInfoConfirmDaily")}
						</button>
						<button
							type="button"
							class={`${CHOICE} border border-board-line`}
							onClick={chooseNever}
						>
							{t("passengerInfoConfirmNever")}
						</button>
						<button
							type="button"
							class={`${CHOICE} ml-auto text-board-dim`}
							onClick={() => setPromptOpen(false)}
						>
							{t("passengerInfoConfirmCancel")}
						</button>
					</div>
				</div>
			)}
			{expanded && !promptOpen && (
				<div id={panelId} class="px-2.5 pt-1 pb-3 min-[360px]:px-3.5">
					<PassengerInfoCarousel messages={messages} showStations />
				</div>
			)}
		</section>
	);
}
