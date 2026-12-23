import { useEffect, useState } from "preact/hooks";
import { formatTime } from "../utils/trainUtils";
import { t } from "../utils/translations";

const MINUTE_MS = 60_000;

/** The time in Helsinki. A tap refreshes the board. */
export default function BoardClock({ onRefresh }: { onRefresh: () => void }) {
	// Pages are built long before they are read, so the server knows no time
	const [time, setTime] = useState<string | null>(null);

	useEffect(() => {
		let timer: ReturnType<typeof setTimeout>;
		const showTime = () => {
			clearTimeout(timer);
			const now = Date.now();
			setTime(formatTime(new Date(now).toISOString()));
			timer = setTimeout(showTime, MINUTE_MS - (now % MINUTE_MS));
		};
		showTime();
		// Phones stop timers while the app is in the background
		document.addEventListener("visibilitychange", showTime);
		return () => {
			clearTimeout(timer);
			document.removeEventListener("visibilitychange", showTime);
		};
	}, []);

	return (
		<button
			type="button"
			// The font's digits differ in width, so there is room for the widest
			// time. Otherwise the title beside it would move from minute to minute.
			class="min-h-11 min-w-[4.4ch] shrink-0 cursor-pointer touch-manipulation select-none rounded-lg text-right text-[22px] focus-visible:outline-2 focus-visible:outline-white min-[390px]:text-[26px]"
			aria-label={[time, t("tapToRefresh")].filter(Boolean).join(", ")}
			onClick={onRefresh}
		>
			{time ?? "--.--"}
		</button>
	);
}
