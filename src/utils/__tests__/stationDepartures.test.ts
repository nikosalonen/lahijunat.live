import { describe, expect, it } from "vitest";
import type { TimeTableRow, Train } from "../../types";
import { getFinalStop } from "../boardRow";
import { expandDepartures, isFullAnswer } from "../stationDepartures";

const NOW = Date.parse("2026-12-22T09:05:00Z");

const at = (time: string) => `2026-12-22T${time}:00.000Z`;

const row = (
	stationShortCode: string,
	type: "ARRIVAL" | "DEPARTURE",
	time: string,
	extra: Partial<TimeTableRow> = {},
): TimeTableRow => ({
	stationShortCode,
	type,
	scheduledTime: at(time),
	trainStopping: true,
	commercialStop: true,
	commercialTrack: "1",
	cancelled: false,
	...extra,
});

const train = (
	trainNumber: string,
	commuterLineID: string,
	timeTableRows: TimeTableRow[],
): Train => ({
	trainNumber,
	commuterLineID,
	timeTableRows,
	operatorUICCode: "10",
	trainCategory: "Commuter",
	trainType: "HL",
	cancelled: false,
});

// A ring line train: Pasila on the way to the airport, and again on the way back
const ringTrain = (
	trainNumber: string,
	[start, outbound, airport, back, end]: string[],
) =>
	train(trainNumber, "P", [
		row("HKI", "DEPARTURE", start),
		row("PSL", "DEPARTURE", outbound),
		row("LEN", "ARRIVAL", airport),
		row("LEN", "DEPARTURE", airport),
		row("PSL", "ARRIVAL", back),
		row("PSL", "DEPARTURE", back),
		row("HKI", "ARRIVAL", end),
	]);

const p8648 = ringTrain("8648", ["08:07", "08:12", "08:40", "09:06", "09:12"]);
const p8656 = ringTrain("8656", ["09:07", "09:12", "09:40", "10:06", "10:12"]);

const kTrain = (departure: string, extra: Partial<TimeTableRow> = {}) =>
	train("8000", "K", [
		row("HKI", "DEPARTURE", "09:05"),
		row("PSL", "DEPARTURE", departure, extra),
		row("KE", "ARRIVAL", "09:40"),
	]);

const expand = (trains: Train[], limit = 30) =>
	expandDepartures(trains, "PSL", NOW, limit);

const departures = (entries: Train[]) =>
	entries.map((entry) => [
		entry.commuterLineID,
		entry.timeTableRows[0].scheduledTime,
	]);

const finalStops = (entries: Train[]) =>
	entries.map((entry) => getFinalStop(entry.timeTableRows));

describe("expandDepartures", () => {
	it("leaves out the departure a ring train has already made", () => {
		const entries = expand([p8648]);

		expect(departures(entries)).toEqual([["P", at("09:06")]]);
		expect(finalStops(entries)).toEqual(["HKI"]);
	});

	it("gives a ring train one entry per departure", () => {
		const entries = expand([p8656]);

		expect(departures(entries)).toEqual([
			["P", at("09:12")],
			["P", at("10:06")],
		]);
		expect(finalStops(entries)).toEqual(["LEN", "HKI"]);
	});

	it("starts each entry at its departure and keeps the origin time", () => {
		const [, second] = expand([p8656]);

		expect(second.timeTableRows).toEqual(p8656.timeTableRows.slice(5));
		expect(second.originDepartureTime).toBe(at("09:07"));
		expect(second).not.toHaveProperty("isDeparted");
		expect(second).not.toHaveProperty("departedAt");
	});

	it("sorts by the live departure time", () => {
		const late = kTrain("09:08", { liveEstimateTime: at("09:20") });

		expect(departures(expand([late, p8656]))).toEqual([
			["P", at("09:12")],
			["K", at("09:08")],
			["P", at("10:06")],
		]);
	});

	it("keeps a departure until it is reported, for 2 minutes at most", () => {
		expect(expand([kTrain("09:04")])).toHaveLength(1);
		expect(expand([kTrain("09:04", { actualTime: at("09:04") })])).toEqual([]);
		expect(expand([kTrain("09:03")])).toEqual([]);
	});

	it("keeps a train that is late by an unknown time", () => {
		expect(expand([kTrain("08:10", { unknownDelay: true })])).toHaveLength(1);
	});

	it("keeps a late train that has not left yet", () => {
		const late = kTrain("08:50", { liveEstimateTime: at("09:07") });

		expect(expand([late])).toHaveLength(1);
	});

	it("keeps a cancelled departure", () => {
		const entries = expand([kTrain("09:10", { cancelled: true })]);

		expect(entries).toHaveLength(1);
	});

	it("leaves out a train that only passes the station", () => {
		expect(expand([kTrain("09:10", { commercialStop: false })])).toEqual([]);
		expect(expand([kTrain("09:10", { trainStopping: false })])).toEqual([]);
	});

	it("leaves out a train that ends at this station", () => {
		const ending = train("8001", "K", [
			row("KE", "DEPARTURE", "08:50"),
			row("PSL", "ARRIVAL", "09:10"),
		]);
		// Departs, but calls nowhere after that
		const passing = train("8002", "K", [
			row("PSL", "DEPARTURE", "09:10"),
			row("HKI", "ARRIVAL", "09:15", { commercialStop: false }),
		]);

		expect(expand([ending, passing])).toEqual([]);
	});

	it("drops rows past the end of a full feed", () => {
		const entries = expand([kTrain("09:10"), p8656], 2);

		expect(departures(entries)).toEqual([
			["K", at("09:10")],
			["P", at("09:12")],
		]);
	});

	it("keeps them when the feed is not full", () => {
		expect(expand([kTrain("09:10"), p8656], 4)).toHaveLength(3);
	});

	it("does not move the end of a full feed for a late train", () => {
		const late = kTrain("09:10", { liveEstimateTime: at("09:40") });
		// The second call, 09:30, is before the late train leaves
		const ring = ringTrain("8656", [
			"09:07",
			"09:12",
			"09:20",
			"09:30",
			"09:36",
		]);

		expect(departures(expand([late, ring], 2))).toEqual([
			["P", at("09:12")],
			["K", at("09:10")],
		]);
	});

	it("keeps a later call that is late past the end of a full feed", () => {
		const ring = train("8656", "P", [
			row("PSL", "DEPARTURE", "09:07"),
			row("PSL", "DEPARTURE", "09:36", { liveEstimateTime: at("09:50") }),
			row("HKI", "ARRIVAL", "09:42"),
		]);

		expect(departures(expand([kTrain("09:39"), ring], 2))).toEqual([
			["P", at("09:07")],
			["K", at("09:39")],
			["P", at("09:36")],
		]);
	});

	it("never cuts a train's first departure, however late", () => {
		const late = kTrain("09:10", { liveEstimateTime: at("09:40") });

		expect(expand([late], 1)).toHaveLength(1);
	});

	const shortened = (...cancelledStops: string[]) =>
		train("8000", "K", [
			row("PSL", "DEPARTURE", "09:10"),
			...["KHK", "KE"].map((code) =>
				row(code, "ARRIVAL", "09:30", {
					cancelled: cancelledStops.includes(code),
				}),
			),
		]);

	it("keeps the destination of a train with every later stop cancelled", () => {
		expect(finalStops(expand([shortened("KHK", "KE")]))).toEqual(["KE"]);
	});

	it("names the last running stop of a shortened train", () => {
		expect(finalStops(expand([shortened("KE")]))).toEqual(["KHK"]);
	});
});

describe("isFullAnswer", () => {
	const isFull = (trains: Train[], limit: number) =>
		isFullAnswer(trains, "PSL", limit);

	// On 2026-12-22 Pasila answered a request for 60 with 59 trains, and one for
	// 300 with 255
	it("counts both calls of a ring train", () => {
		expect(isFull([kTrain("09:10"), p8656], 3)).toBe(true);
		expect(isFull([kTrain("09:10"), p8656], 4)).toBe(false);
	});

	it("does not count a call the ring train has already made", () => {
		const [first, second, ...rest] = p8648.timeTableRows;
		const onItsWayBack = {
			...p8648,
			timeTableRows: [first, { ...second, actualTime: at("08:12") }, ...rest],
		};

		expect(isFull([onItsWayBack], 1)).toBe(true);
		expect(isFull([onItsWayBack], 2)).toBe(false);
	});

	it("counts every train at least once", () => {
		const leftEarly = kTrain("09:10", { actualTime: at("09:04") });

		expect(isFull([leftEarly], 1)).toBe(true);
	});
});
