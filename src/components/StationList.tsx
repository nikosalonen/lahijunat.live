/** @format */

import type { RefObject } from "preact";
import {
	useCallback,
	useEffect,
	useId,
	useMemo,
	useRef,
	useState,
} from "preact/hooks";
import { useAttributeLanguage } from "../hooks/useAttributeLanguage";
import { useLanguageChange } from "../hooks/useLanguageChange";
import type { Station } from "../types";
import { hapticSelection } from "../utils/haptics";
import { getLocalizedStationName } from "../utils/stationNames";
import { t } from "../utils/translations";
import StationListSkeleton from "./StationListSkeleton";
import StationOption from "./StationOption";

const normalizeKey = (s: string) =>
	s
		.toLowerCase()
		.normalize("NFD")
		.replace(/[\u0300-\u036f]/g, "") // remove diacritics
		.replace(/\p{P}/gu, "") // remove all Unicode punctuation
		.replace(/\s+/g, ""); // remove all whitespace

interface Props {
	stations: Station[];
	onStationSelect: (station: Station) => void;
	/** Adds a button that removes the chosen destination. */
	onClear?: () => void;
	/**
	 * What it means to choose no station. The first option of the list, which
	 * calls `onClear`, and shown in the closed field when nothing is chosen.
	 */
	emptyChoice?: string;
	selectedValue?: string | null;
	isOpen: boolean;
	onOpenChange: (isOpen: boolean) => void;
	inputRef?: RefObject<HTMLInputElement | null>;
	isLoading?: boolean;
	onFocus?: () => void;
	labelId?: string;
}

const CONTAINER_CLASS = "station-list-container";

const getStationLabel = ({ name, shortCode }: Station) =>
	`${getLocalizedStationName(name, shortCode)} (${shortCode})`;

export default function StationList({
	stations,
	onStationSelect,
	onClear,
	emptyChoice,
	selectedValue,
	isOpen,
	onOpenChange,
	inputRef,
	isLoading = false,
	onFocus,
	labelId,
}: Props) {
	const listboxId = useId();
	const [searchTerm, setSearchTerm] = useState("");
	const [highlightedIndex, setHighlightedIndex] = useState(-1);
	const localInputRef = useRef<HTMLInputElement>(null);
	const finalInputRef = inputRef || localInputRef;
	const listboxRef = useRef<HTMLDivElement>(null);

	const langToken = useLanguageChange();
	const attributeLang = useAttributeLanguage();

	const handleSelect = useCallback(
		/** null for the choice of no station */
		(station: Station | null) => {
			hapticSelection();
			// Closed first, so that the parent can open the next list
			onOpenChange(false);
			if (station) onStationSelect(station);
			else onClear?.();
			setSearchTerm("");
			setHighlightedIndex(-1);
			finalInputRef.current?.blur();
		},
		[onStationSelect, onClear, onOpenChange, finalInputRef],
	);

	useEffect(() => {
		const handleClickOutside = (event: MouseEvent) => {
			const target = event.target as HTMLElement;
			const container = target.closest(`.${CONTAINER_CLASS}`);
			const isInput = target.tagName === "INPUT";

			// Only close if clicking outside and not on the input
			if (!container && !isInput) {
				onOpenChange(false);
				setSearchTerm("");
				setHighlightedIndex(-1);
			}
		};

		document.addEventListener("mousedown", handleClickOutside);
		return () => document.removeEventListener("mousedown", handleClickOutside);
	}, [onOpenChange]);

	const handleInputClick = (e: MouseEvent) => {
		// Prevent the click outside handler from immediately closing
		e.stopPropagation();
		onOpenChange(true);
		setSearchTerm("");
		setHighlightedIndex(-1);
		onFocus?.();
	};

	const stationIndex = useMemo(
		() =>
			stations.map((s) => {
				const localizedName = getLocalizedStationName(s.name, s.shortCode);
				const name = localizedName.toLowerCase();
				const combined = `${localizedName} (${s.shortCode})`.toLowerCase();
				return {
					ref: s,
					name,
					localizedName,
					codeNorm: normalizeKey(s.shortCode),
					combined,
					combinedNorm: normalizeKey(combined),
				};
			}),
		[stations, langToken],
	);

	const filteredStations = useMemo(() => {
		const search = searchTerm.trim().toLowerCase();
		const normalizedSearch = normalizeKey(searchTerm);
		return stationIndex
			.filter(
				(i) =>
					i.name.includes(search) ||
					i.codeNorm.includes(normalizedSearch) ||
					i.combined.includes(search) ||
					i.combinedNorm.includes(normalizedSearch),
			)
			.map((i) => i.ref);
	}, [stationIndex, searchTerm]);

	// null is the choice of no station. A search is for a station's name.
	const hasEmptyChoice = Boolean(emptyChoice) && !searchTerm;
	const options = useMemo(() => {
		// While loading, the stations are still the previous ones
		const shownStations = isLoading ? [] : filteredStations;
		return hasEmptyChoice ? [null, ...shownStations] : shownStations;
	}, [hasEmptyChoice, isLoading, filteredStations]);

	const selectedStation = useMemo(
		() => stations.find((s) => s.shortCode === selectedValue),
		[stations, selectedValue],
	);

	// Reset highlighted index when filtering changes
	useEffect(() => {
		setHighlightedIndex(-1);
	}, [options]);

	const isHighlighting =
		highlightedIndex >= 0 && highlightedIndex < options.length;

	const handleKeyDown = (e: globalThis.KeyboardEvent) => {
		if (!isOpen) {
			if (e.key === "Enter" || e.key === " " || e.key === "ArrowDown") {
				e.preventDefault();
				onOpenChange(true);
				setSearchTerm("");
				setHighlightedIndex(-1);
				onFocus?.();
			}
			return;
		}

		switch (e.key) {
			case "ArrowDown":
				e.preventDefault();
				setHighlightedIndex((prev) =>
					prev < options.length - 1 ? prev + 1 : 0,
				);
				break;
			case "ArrowUp":
				e.preventDefault();
				setHighlightedIndex((prev) =>
					prev > 0 ? prev - 1 : options.length - 1,
				);
				break;
			case "Enter":
				e.preventDefault();
				if (isHighlighting) {
					handleSelect(options[highlightedIndex]);
				} else if (
					!isLoading &&
					filteredStations.length === 1 &&
					highlightedIndex === -1
				) {
					handleSelect(filteredStations[0]);
				}
				break;
			case "Escape":
				e.preventDefault();
				onOpenChange(false);
				setSearchTerm("");
				setHighlightedIndex(-1);
				break;
			case "Tab":
				onOpenChange(false);
				setSearchTerm("");
				setHighlightedIndex(-1);
				break;
		}
	};

	// Debounced screen reader announcement for search results
	const [announcement, setAnnouncement] = useState("");
	useEffect(() => {
		if (!isOpen || !searchTerm) {
			setAnnouncement("");
			return;
		}
		const timer = setTimeout(() => {
			const count = filteredStations.length;
			setAnnouncement(
				count === 0 ? t("noStationsFound") : `${count} ${t("stationsFound")}`,
			);
		}, 300);
		return () => clearTimeout(timer);
	}, [filteredStations.length, isOpen, searchTerm, langToken]);

	const filteredCount = filteredStations.length;
	const canClear = Boolean(onClear && selectedStation);

	return (
		<div className="relative station-list-container">
			<input
				ref={finalInputRef}
				type="text"
				role="combobox"
				aria-expanded={isOpen}
				aria-autocomplete="list"
				aria-labelledby={labelId}
				aria-activedescendant={
					isHighlighting ? `option-${highlightedIndex}` : undefined
				}
				aria-controls={isOpen ? listboxId : undefined}
				value={
					isOpen
						? searchTerm
						: selectedStation
							? getStationLabel(selectedStation)
							: (emptyChoice ?? "")
				}
				onClick={handleInputClick}
				onFocus={() => {
					onOpenChange(true);
					setSearchTerm("");
					setHighlightedIndex(-1);
					onFocus?.();
				}}
				onInput={(e) => {
					// The closed field shows the choice, which is not part of a search
					setSearchTerm(isOpen ? e.currentTarget.value : (e.data ?? ""));
					if (!isOpen) {
						onOpenChange(true);
					}
				}}
				onKeyDown={handleKeyDown}
				placeholder={t("placeholder", attributeLang)}
				className={`input input-bordered w-full h-12 dark:text-white touch-manipulation shadow-lg text-base ${canClear ? "pr-12" : ""}`}
			/>
			{canClear && (
				<button
					type="button"
					onClick={() => {
						hapticSelection();
						onClear?.();
					}}
					aria-label={t("clearDestination", attributeLang)}
					// Above the input, which DaisyUI lifts while it has the focus
					className="btn btn-ghost btn-square absolute right-0 top-0 z-10 h-12 w-12 text-base-content/70"
				>
					<svg
						className="size-5"
						viewBox="0 0 24 24"
						fill="none"
						stroke="currentColor"
						strokeWidth="2"
						strokeLinecap="round"
						aria-hidden="true"
					>
						<path d="M18 6 6 18M6 6l12 12" />
					</svg>
				</button>
			)}
			<output className="sr-only" aria-live="polite">
				{announcement}
			</output>
			{isOpen && (
				<div
					ref={listboxRef}
					id={listboxId}
					data-testid="station-listbox"
					role="listbox"
					className={`menu absolute left-0 right-0 top-full bg-base-100 rounded-box w-full mt-2 border border-base-content/30 ${
						isLoading || filteredCount >= 5 ? "min-h-[12rem]" : ""
					} max-h-[50vh] sm:max-h-60 overflow-y-auto flex-nowrap shadow-xl z-50 dropdown-enter`}
					style={{
						touchAction: "pan-y",
						WebkitOverflowScrolling: "touch",
						overscrollBehavior: "contain",
					}}
				>
					{options.map((station, index) => (
						<StationOption
							key={station?.shortCode ?? "empty-choice"}
							label={station ? getStationLabel(station) : (emptyChoice ?? "")}
							index={index}
							isSelected={selectedStation?.shortCode === station?.shortCode}
							isHighlighted={index === highlightedIndex}
							onSelect={() => handleSelect(station)}
						/>
					))}
					{isLoading && <StationListSkeleton />}
				</div>
			)}
		</div>
	);
}
