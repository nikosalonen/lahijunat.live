import { describe, expect, it } from "vitest";
import type { TimeTableRow, Train } from "../../types";
import {
	buildBoardRow,
	getFinalStop,
	getRouteDurations,
	isSameRow,
} from "../boardRow";

const now = new Date("2026-12-22T09:00:00Z");

/** An ISO time the given number of seconds after `now`. */
const at = (seconds: number) =>
	new Date(now.getTime() + seconds * 1000).toISOString();

const row = (
	stationShortCode: string,
	type: "DEPARTURE" | "ARRIVAL",
	overrides: Partial<TimeTableRow> = {},
): TimeTableRow => ({
	stationShortCode,
	type,
	trainStopping: true,
	commercialStop: true,
	commercialTrack: "1",
	cancelled: false,
	scheduledTime: at(600),
	...overrides,
});

/** A departure from the first station, then an arrival at each later one. */
const rows = (first: string, ...later: string[]) => [
	row(first, "DEPARTURE"),
	...later.map((code) => row(code, "ARRIVAL")),
];

const train = (
	departure: Partial<TimeTableRow> = {},
	arrival: Partial<TimeTableRow> = {},
	overrides: Partial<Train> = {},
): Train => ({
	operatorUICCode: "10",
	trainCategory: "Commuter",
	trainType: "HL",
	cancelled: false,
	commuterLineID: "R",
	trainNumber: "9501",
	timeTableRows: [
		row("HKI", "DEPARTURE", departure),
		row("TKL", "ARRIVAL", {
			commercialTrack: "3",
			scheduledTime: at(1800),
			...arrival,
		}),
	],
	...overrides,
});

const build = (input: Train, durations?: number[]) => {
	const model = buildBoardRow(input, "HKI", "TKL", now, durations);
	if (!model) throw new Error("expected a row");
	return model;
};

describe("getFinalStop", () => {
	it("shows the airport when the train passes it later", () => {
		expect(getFinalStop(rows("HKI", "TKL", "LEN", "MYR", "HKI"))).toBe("LEN");
	});

	it("shows the last stop when the train starts at the airport", () => {
		expect(getFinalStop(rows("LEN", "MYR", "HKI"))).toBe("HKI");
	});

	it("shows the last stop of a plain route", () => {
		expect(getFinalStop(rows("HKI", "KE", "RI"))).toBe("RI");
	});

	it("ignores a last stop without passengers", () => {
		const timetable = [
			...rows("HKI", "KE", "RI"),
			row("HPL", "ARRIVAL", { commercialStop: false }),
			row("HYV", "ARRIVAL", { trainStopping: false }),
		];
		expect(getFinalStop(timetable)).toBe("RI");
	});

	it("skips cancelled stops at the end of a shortened train", () => {
		const timetable = [
			...rows("HKI", "KE"),
			row("LEN", "ARRIVAL", { cancelled: true }),
			row("RI", "ARRIVAL", { cancelled: true }),
		];
		expect(getFinalStop(timetable)).toBe("KE");
	});

	it("keeps the final stop of a fully cancelled train", () => {
		const timetable = rows("HKI", "KE", "RI").map((stop) => ({
			...stop,
			cancelled: true,
		}));
		expect(getFinalStop(timetable)).toBe("RI");
	});

	it("is null when there is no later stop", () => {
		expect(getFinalStop(rows("HKI"))).toBeNull();
	});
});

describe("getRouteDurations", () => {
	it("gives the timetable minutes of each trip, whatever the delay", () => {
		const late = train({}, { liveEstimateTime: at(3000) });
		const longer = train({}, { scheduledTime: at(2400) });
		expect(getRouteDurations([late, longer], "HKI", "TKL")).toEqual([20, 30]);
	});

	it("leaves out trains that do not make the trip", () => {
		expect(getRouteDurations([train()], "HKI", "TPE")).toEqual([]);
		expect(getRouteDurations([train()], "TPE", "TKL")).toEqual([]);
	});

	it("counts from the reader's stop when the train ends where it began", () => {
		const loop = train();
		loop.timeTableRows = [
			row("TKL", "DEPARTURE", { scheduledTime: at(0) }),
			row("HKI", "ARRIVAL", { scheduledTime: at(600) }),
			row("HKI", "DEPARTURE", { scheduledTime: at(660) }),
			row("TKL", "ARRIVAL", { scheduledTime: at(1260) }),
		];
		expect(getRouteDurations([loop], "HKI", "TKL")).toEqual([10]);
	});
});

describe("buildBoardRow", () => {
	it("flattens a train on a route", () => {
		expect(build(train())).toEqual({
			key: `9501-${at(600)}`,
			line: "R",
			scheduledTime: at(600),
			newTime: null,
			unknownDelay: false,
			arrivalTime: at(1800),
			finalStop: "TKL",
			track: "1",
			arrivalTrack: "3",
			cancelled: false,
			departed: false,
			minutesLeft: 10,
			leavingSoon: false,
			durationMinutes: 20,
			speed: "normal",
		});
	});

	it.each([
		[179, 2],
		[30, 0],
		[1830, 30],
		[1860, null],
		[-1, 0],
	])("counts %i seconds to departure as %s minutes", (seconds, minutes) => {
		const model = build(train({ scheduledTime: at(seconds) }));
		expect(model.minutesLeft).toBe(minutes);
	});

	it.each([
		[5, true],
		[6, false],
	])("at %i minutes leavingSoon is %s", (minutes, leavingSoon) => {
		const model = build(train({ scheduledTime: at(minutes * 60) }));
		expect(model.leavingSoon).toBe(leavingSoon);
	});

	it("hides a new time when only 1 minute late", () => {
		const model = build(
			train({ liveEstimateTime: at(660), differenceInMinutes: 1 }),
		);
		expect(model.newTime).toBeNull();
	});

	it("shows a new time when 2 minutes late", () => {
		const model = build(
			train({ liveEstimateTime: at(720), differenceInMinutes: 2 }),
		);
		expect(model.newTime).toBe(at(720));
		expect(model.scheduledTime).toBe(at(600));
		expect(model.minutesLeft).toBe(12);
	});

	it.each([
		[1, 1800],
		[2, 1920],
	])("with an arrival %i minutes late shows the right time", (late, shown) => {
		const model = build(
			train(
				{},
				{
					liveEstimateTime: at(1800 + late * 60),
					differenceInMinutes: late,
				},
			),
		);
		expect(model.arrivalTime).toBe(at(shown));
		expect(model.durationMinutes).toBe(20 + late);
	});

	it("passes on an unknown delay", () => {
		expect(build(train({ unknownDelay: true })).unknownDelay).toBe(true);
	});

	it.each([
		["train", {}, { cancelled: true }],
		["departure", { cancelled: true }, {}],
	])("drops live facts when the %s is cancelled", (_, departure, overrides) => {
		const late = {
			scheduledTime: at(120),
			liveEstimateTime: at(300),
			differenceInMinutes: 3,
			unknownDelay: true,
		};

		expect(
			build(train({ ...late, ...departure }, {}, overrides)),
		).toMatchObject({
			cancelled: true,
			newTime: null,
			unknownDelay: false,
			minutesLeft: null,
			leavingSoon: false,
		});
	});

	it("a train that skips the reader's stop is cancelled for this route", () => {
		const shortened = train({ scheduledTime: at(120) }, { cancelled: true });
		shortened.timeTableRows.splice(1, 0, row("KE", "ARRIVAL"));

		expect(build(shortened)).toMatchObject({
			cancelled: true,
			minutesLeft: null,
		});
		expect(buildBoardRow(shortened, "HKI", null, now)).toMatchObject({
			cancelled: false,
			minutesLeft: 2,
		});
	});

	it("keeps the scheduled arrival when the arrival is cancelled", () => {
		const model = build(
			train(
				{},
				{
					cancelled: true,
					liveEstimateTime: at(1920),
					differenceInMinutes: 2,
				},
			),
		);
		expect(model.arrivalTime).toBe(at(1800));
	});

	it("a train past its time stays, with 0 minutes left, until its departure is reported", () => {
		expect(build(train({ scheduledTime: at(-90) }))).toMatchObject({
			departed: false,
			minutesLeft: 0,
			leavingSoon: true,
		});
		expect(
			build(train({ scheduledTime: at(-90), actualTime: at(-20) })),
		).toMatchObject({ departed: true, minutesLeft: null, leavingSoon: false });
	});

	it("a report from a later stop also means that the train has left", () => {
		const model = build(
			train({ scheduledTime: at(-90) }, { actualTime: at(-10) }),
		);
		expect(model.departed).toBe(true);
	});

	it("gives up waiting for the report after 2 minutes", () => {
		expect(build(train({ scheduledTime: at(-119) })).departed).toBe(false);
		expect(build(train({ scheduledTime: at(-120) })).departed).toBe(true);
	});

	describe("a train that is late by an unknown time", () => {
		const late = (departure: Partial<TimeTableRow>) =>
			build(train({ unknownDelay: true, ...departure }));

		it("stays for 2 hours, without minutes left", () => {
			expect(late({ scheduledTime: at(-72 * 60) })).toMatchObject({
				departed: false,
				unknownDelay: true,
				minutesLeft: null,
			});
			expect(late({ scheduledTime: at(-120 * 60) }).departed).toBe(true);
		});

		it("waits only 2 minutes when it has an estimate", () => {
			const scheduledTime = at(-600);
			expect(late({ scheduledTime, liveEstimateTime: at(-120) }).departed).toBe(
				true,
			);
		});
	});

	describe("a cancelled train", () => {
		const cancelled = (departure: Partial<TimeTableRow>) =>
			build(train({ cancelled: true, ...departure }));

		it("stays for 30 minutes past its time", () => {
			expect(cancelled({ scheduledTime: at(-29 * 60) })).toMatchObject({
				cancelled: true,
				departed: false,
				minutesLeft: null,
			});
			expect(cancelled({ scheduledTime: at(-30 * 60) }).departed).toBe(true);
		});

		it("counts from the estimate it had", () => {
			const scheduledTime = at(-60 * 60);
			const liveEstimateTime = at(-29 * 60);
			expect(cancelled({ scheduledTime, liveEstimateTime }).departed).toBe(
				false,
			);
		});

		it("stays as long as before when it was late by an unknown time", () => {
			const scheduledTime = at(-72 * 60);
			expect(cancelled({ scheduledTime, unknownDelay: true }).departed).toBe(
				false,
			);
		});
	});

	it("calls a trip slow from its scheduled length", () => {
		expect(build(train(), [12, 12, 12]).speed).toBe("slow");
	});

	it("does not call a delayed trip slow", () => {
		const delayed = train(
			{},
			{ liveEstimateTime: at(2400), differenceInMinutes: 10 },
		);
		expect(build(delayed, [20, 20, 20]).speed).toBe("normal");
	});

	it("leaves arrival facts empty on a station board", () => {
		const model = buildBoardRow(train(), "HKI", null, now, [12, 12, 12]);
		expect(model).toMatchObject({
			arrivalTime: null,
			arrivalTrack: null,
			durationMinutes: null,
			speed: "normal",
			finalStop: "TKL",
		});
	});

	it("ignores stops the train made before this station", () => {
		const loop = train({}, {}, { timeTableRows: rows("HKI", "LEN", "MYR") });
		loop.timeTableRows.push(
			row("MYR", "DEPARTURE"),
			row("HKI", "ARRIVAL", { scheduledTime: at(1200) }),
		);

		const model = buildBoardRow(loop, "MYR", "HKI", now);
		expect(model?.finalStop).toBe("HKI");
		expect(model?.arrivalTime).toBe(at(1200));
	});

	it("falls back when the feed leaves fields out", () => {
		const model = build(
			train(
				{ commercialTrack: undefined },
				{ commercialTrack: undefined, commercialStop: false },
				{ commuterLineID: undefined },
			),
		);
		expect(model).toMatchObject({
			line: "",
			track: "",
			arrivalTrack: null,
			finalStop: "TKL",
		});
	});

	it("is null when the station is not in the timetable", () => {
		expect(buildBoardRow(train(), "PSL", "TKL", now)).toBeNull();
	});
});

describe("isSameRow", () => {
	it("is true for two models built from equal data", () => {
		expect(isSameRow(build(train()), build(train()))).toBe(true);
	});

	it("is false when only the track differs", () => {
		const moved = build(train({ commercialTrack: "2" }));
		expect(isSameRow(build(train()), moved)).toBe(false);
	});
});
