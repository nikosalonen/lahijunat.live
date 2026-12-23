/** @format */

import { useEffect, useState } from "preact/hooks";
import { featureAnnouncementConfig } from "../config/featureAnnouncement";
import { useLanguageChange } from "../hooks/useLanguageChange";
import { hapticLight } from "../utils/haptics";
import { t, tf } from "../utils/translations";

const STORAGE_KEY_PREFIX = "featureAnnouncement_";

export default function FeatureAnnouncement() {
	const [isVisible, setIsVisible] = useState(false);
	useLanguageChange();

	const { enabled, version, showDelay, features } = featureAnnouncementConfig;
	const storageKey = `${STORAGE_KEY_PREFIX}${version}`;
	// "2.0.0" → "2.0"
	const shortVersion = version.split(".").slice(0, 2).join(".");

	useEffect(() => {
		// Don't show if disabled in config
		if (!enabled || features.length === 0) {
			return;
		}

		try {
			const dismissed = localStorage.getItem(storageKey);
			if (!dismissed) {
				const timer = setTimeout(() => setIsVisible(true), showDelay);
				return () => clearTimeout(timer);
			}
		} catch {
			// Ignore localStorage errors
		}
	}, [enabled, storageKey, showDelay, features.length]);

	const handleDismiss = () => {
		hapticLight();
		setIsVisible(false);
		try {
			localStorage.setItem(storageKey, "true");
		} catch {
			// Ignore localStorage errors
		}
	};

	if (!isVisible) return null;

	return (
		<output
			aria-live="polite"
			className="fixed left-4 right-4 sm:left-auto sm:right-4 sm:max-w-sm z-[1000] animate-slide-up block"
			style={{ bottom: "max(1rem, env(safe-area-inset-bottom))" }}
		>
			{/* On a phone the card covers the train list, so it is kept short there:
			    the close button is the only way to dismiss it. From sm up the
			    "Got it" button is shown under the list as well. */}
			<div className="grid grid-cols-[minmax(0,1fr)_auto] items-center sm:items-start gap-x-2 sm:gap-x-3 bg-primary text-primary-content rounded-xl shadow-xl p-3 sm:p-4">
				<h3 className="min-w-0 font-bold text-base">
					{tf("newFeaturesTitle", { version: shortVersion })}
				</h3>
				<button
					type="button"
					onClick={handleDismiss}
					className="relative after:absolute after:-inset-2 p-1 hover:bg-white/20 rounded-full transition-colors"
					aria-label={t("dismiss")}
				>
					<svg
						className="w-5 h-5"
						fill="none"
						stroke="currentColor"
						viewBox="0 0 24 24"
						aria-hidden="true"
					>
						<path
							strokeLinecap="round"
							strokeLinejoin="round"
							strokeWidth={2}
							d="M6 18L18 6M6 6l12 12"
						/>
					</svg>
				</button>
				<ul className="col-span-2 sm:col-span-1 mt-1.5 sm:mt-1 pl-5 list-disc text-sm text-white/90 space-y-1">
					{features.map((feature) => (
						<li key={feature.translationKey}>{t(feature.translationKey)}</li>
					))}
				</ul>
				<button
					type="button"
					onClick={handleDismiss}
					className="hidden sm:inline-flex sm:col-start-1 justify-self-start mt-3 btn btn-sm bg-white/20 hover:bg-white/30 border-white/30 hover:border-white/50 text-white font-medium transition-all"
				>
					{t("newFeaturesDismiss")}
				</button>
			</div>
		</output>
	);
}
