export const HeartIcon = ({
	class: className,
	outlined = false,
	testId,
}: {
	class: string;
	outlined?: boolean;
	testId?: string;
}) => (
	<svg
		class={className}
		fill={outlined ? "none" : "currentColor"}
		stroke="currentColor"
		strokeWidth={outlined ? 2 : 0}
		viewBox="0 0 20 20"
		aria-hidden="true"
		data-testid={testId}
	>
		<path
			fillRule="evenodd"
			d="M3.172 5.172a4 4 0 015.656 0L10 6.343l1.172-1.171a4 4 0 115.656 5.656L10 17.657l-6.828-6.829a4 4 0 010-5.656z"
			clipRule="evenodd"
		/>
	</svg>
);

export const WarningIcon = ({
	class: className,
	testId,
}: {
	class: string;
	testId?: string;
}) => (
	<svg
		class={`shrink-0 text-board-warn ${className}`}
		viewBox="0 0 24 24"
		fill="none"
		stroke="currentColor"
		stroke-width="2.5"
		stroke-linecap="round"
		stroke-linejoin="round"
		aria-hidden="true"
		data-testid={testId}
	>
		<circle cx="12" cy="12" r="10" />
		<line x1="12" y1="8" x2="12" y2="12" />
		<line x1="12" y1="16" x2="12.01" y2="16" />
	</svg>
);
