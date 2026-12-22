module.exports = {
	globDirectory: "dist/",
	globPatterns: ["**/*.{js,css,xml,eot,ttf,woff,woff2,png,svg,json}"],
	// Avoid precaching HTML pages to keep install size small; use runtime caching instead.
	// The route-info files are fetched one at a time as readers pick stations.
	globIgnores: ["**/*.html", "route-info/**"],
	swDest: "dist/sw.js",
	mode: "production",

	// Service worker configuration
	// Auto-activate new versions: the client shows a brief toast instead of a
	// blocking "update available" banner (see public/sw-register.js).
	skipWaiting: true,
	clientsClaim: true,

	// Enable navigation preload
	navigationPreload: true,

	// Add custom message handling for skip waiting
	additionalManifestEntries: [],
	cleanupOutdatedCaches: true,

	// Import custom utilities
	importScripts: ["sw-utils.js"],

	// Runtime caching strategies
	runtimeCaching: [
		{
			// HTML pages: NetworkFirst to prevent navigation preload cancellation
			urlPattern: ({ request }) => request.mode === "navigate",
			handler: "NetworkFirst",
			options: {
				cacheName: "pages",
				networkTimeoutSeconds: 3,
				cacheableResponse: {
					statuses: [0, 200],
				},
				expiration: {
					maxEntries: 50,
					maxAgeSeconds: 60 * 60 * 24, // 24 hours
				},
			},
		},
		{
			// API responses from Digitraffic: prefer fresh data, fall back to cache
			// Not live trains: a cached answer would pass for a fresh one
			urlPattern: ({ url }) =>
				url.origin === "https://rata.digitraffic.fi" &&
				url.pathname.startsWith("/api/") &&
				!url.pathname.startsWith("/api/v1/live-trains"),
			handler: "NetworkFirst",
			options: {
				cacheName: "api-digitraffic",
				networkTimeoutSeconds: 5,
				cacheableResponse: {
					statuses: [0, 200],
				},
				expiration: {
					maxEntries: 100,
					maxAgeSeconds: 60 * 5, // 5 minutes
				},
			},
		},
		{
			// Static JS/CSS from our origin: StaleWhileRevalidate
			urlPattern: ({ request, url }) =>
				url.origin === self.location.origin &&
				(request.destination === "script" || request.destination === "style"),
			handler: "StaleWhileRevalidate",
			options: {
				cacheName: "static-resources",
				cacheableResponse: {
					statuses: [0, 200],
				},
			},
		},
		{
			// Images: StaleWhileRevalidate with expiration
			urlPattern: ({ request }) => request.destination === "image",
			handler: "StaleWhileRevalidate",
			options: {
				cacheName: "images",
				expiration: {
					maxEntries: 200,
					maxAgeSeconds: 60 * 60 * 24 * 30, // 30 days
				},
			},
		},
		{
			// Fonts: Cache-first, long TTL
			urlPattern: ({ url, request }) =>
				request.destination === "font" ||
				/\.(?:woff2?|ttf|eot)$/i.test(url.pathname),
			handler: "CacheFirst",
			options: {
				cacheName: "fonts",
				cacheableResponse: {
					statuses: [0, 200],
				},
				expiration: {
					maxEntries: 30,
					maxAgeSeconds: 60 * 60 * 24 * 365, // 1 year
				},
			},
		},
	],
};
