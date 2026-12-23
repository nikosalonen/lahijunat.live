import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const alertTarget = {
	trainNumber: 9638,
	departureDate: "2026-10-27",
	from: "RI",
	to: "HKI",
	fromName: "Riihimäki",
	toName: "Helsinki",
	title: "R 08:25 Riihimäki → Helsinki",
	cancelled: false,
};

describe("storage on the localStorage fallback", () => {
	beforeEach(() => {
		window.localStorage.clear();
		// storage.ts keeps its cache in module state; load a fresh copy per test.
		vi.resetModules();
	});

	it("keeps alertTarget when favorites are reloaded", async () => {
		window.localStorage.setItem(
			"highlightedTrains",
			JSON.stringify({
				"9638": {
					highlighted: true,
					removeAfter: "2099-01-01T00:00:00.000Z",
					journeyKey: "9638",
					alertTarget,
				},
			}),
		);

		const storage = await import("../storage");
		await storage.initStorage();

		// jsdom has no IndexedDB, so this exercises the fallback path.
		expect(storage.getStorageType()).toBe("localstorage");
		expect(storage.getFavoritesSync()["9638"]?.alertTarget).toEqual(
			alertTarget,
		);
	});

	it("at the start, drops only favorites that no late train can still need", async () => {
		const hoursAgo = (hours: number) =>
			new Date(Date.now() - hours * 60 * 60_000).toISOString();
		const saved = (removeAfter: string) => ({ highlighted: true, removeAfter });
		window.localStorage.setItem(
			"highlightedTrains",
			JSON.stringify({ "1": saved(hoursAgo(2)), "2": saved(hoursAgo(13)) }),
		);

		const storage = await import("../storage");
		await storage.initStorage();

		expect(Object.keys(storage.getFavoritesSync())).toEqual(["1"]);
	});
});

describe("storage when localStorage refuses to write", () => {
	const favorite = { highlighted: true, journeyKey: "9638-RI-HKI" };

	beforeEach(() => {
		window.localStorage.clear();
		vi.resetModules();
	});

	afterEach(() => {
		vi.restoreAllMocks();
	});

	/** Only the favorites are too big. The small write that tests it works. */
	const refuseFavorites = () => {
		const setItem = Storage.prototype.setItem;
		vi.spyOn(Storage.prototype, "setItem").mockImplementation(function (
			this: Storage,
			key,
			value,
		) {
			if (key === "highlightedTrains") {
				throw new DOMException("full", "QuotaExceededError");
			}
			setItem.call(this, key, value);
		});
	};

	it("a favorite that can't be saved is not a favorite", async () => {
		const storage = await import("../storage");
		refuseFavorites();

		await expect(storage.setFavorite("9638", favorite)).rejects.toThrow("full");

		expect(storage.getStorageType()).toBe("localstorage");
		expect(storage.getFavoritesSync()).toEqual({});
	});

	it("an old favorite that can't be dropped at the start doesn't cost the others", async () => {
		vi.spyOn(console, "warn").mockImplementation(() => {});
		window.localStorage.setItem(
			"highlightedTrains",
			JSON.stringify({
				"1": { highlighted: true, removeAfter: "2020-01-01T00:00:00.000Z" },
				"9638": favorite,
			}),
		);
		const storage = await import("../storage");
		refuseFavorites();

		await storage.initStorage();

		expect(Object.keys(storage.getFavoritesSync())).toEqual(["9638"]);
	});
});

describe("storage in a database that refuses to write", () => {
	const favorite = { highlighted: true, journeyKey: "9638-RI-HKI" };
	const onChange = vi.fn();

	/** A database that holds `saved`. Writes fail as they do on a full phone. */
	const openFullDatabase = (saved: object[]) => {
		const db = {
			objectStoreNames: { contains: () => true },
			transaction: (_store: string, mode: string) => {
				const transaction: Record<string, unknown> = {
					error: new DOMException("full", "QuotaExceededError"),
				};
				const run = (result?: object[]) => {
					const request: Record<string, unknown> = { result };
					queueMicrotask(() => {
						(request.onsuccess as () => void)?.();
						// The request succeeds, but the change can't be stored
						if (mode === "readwrite") (transaction.onabort as () => void)?.();
					});
					return request;
				};
				transaction.objectStore = () => ({
					getAll: () => run(saved),
					put: () => run(),
					delete: () => run(),
				});
				return transaction;
			},
		};
		vi.stubGlobal("indexedDB", {
			open: () => {
				const request: Record<string, unknown> = { result: db };
				queueMicrotask(() => (request.onsuccess as () => void)?.());
				return request;
			},
		});
	};

	beforeEach(() => {
		window.localStorage.clear();
		vi.resetModules();
		vi.spyOn(console, "log").mockImplementation(() => {});
		onChange.mockClear();
		window.addEventListener("favorites-changed", onChange);
	});

	afterEach(() => {
		window.removeEventListener("favorites-changed", onChange);
		vi.unstubAllGlobals();
		vi.restoreAllMocks();
	});

	it("a favorite that can't be saved is not a favorite", async () => {
		openFullDatabase([]);
		const storage = await import("../storage");

		await expect(storage.setFavorite("9638", favorite)).rejects.toThrow("full");

		expect(storage.getFavoritesSync()).toEqual({});
		expect(onChange).not.toHaveBeenCalled();
	});

	it("a favorite that can't be changed or removed stays as it was", async () => {
		openFullDatabase([{ trainNumber: "9638", ...favorite }]);
		const storage = await import("../storage");

		await expect(
			storage.updateFavorite("9638", { track: "4" }),
		).rejects.toThrow("full");
		await expect(storage.removeFavorite("9638")).rejects.toThrow("full");

		expect(storage.getFavoritesSync()).toEqual({
			"9638": { trainNumber: "9638", ...favorite },
		});
	});

	it("an old favorite that can't be dropped at the start doesn't cost the others", async () => {
		vi.spyOn(console, "warn").mockImplementation(() => {});
		openFullDatabase([
			{
				trainNumber: "1",
				highlighted: true,
				removeAfter: "2020-01-01T00:00:00.000Z",
			},
			{ trainNumber: "9638", ...favorite },
		]);
		const storage = await import("../storage");

		await storage.initStorage();

		expect(Object.keys(storage.getFavoritesSync())).toEqual(["9638"]);
	});
});
