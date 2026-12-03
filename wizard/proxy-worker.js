// Zamn Wizard Proxy — a tiny, stateless relay worker.
// =====================================================================
// WHY THIS EXISTS
//   Browsers refuse direct calls from web pages to api.cloudflare.com
//   (the Cloudflare API sends no CORS headers), so the Zamn Deploy
//   Wizard relays every API call through this worker, which runs on
//   YOUR OWN Cloudflare account.
//
// WHAT IT DOES
//   1. Accepts requests from the wizard (your API token travels in the
//      Authorization header).
//   2. Forwards them unchanged to https://api.cloudflare.com/client/v4/...
//   3. Returns Cloudflare's answer with the CORS headers added.
//
// PRIVACY
//   Stateless: nothing is stored, logged, or sent anywhere else. Your
//   token only passes through this worker on your own account.
//
// SETUP
//   Cloudflare dashboard → Workers & Pages → Create Worker → name it
//   "zamn-proxy" → Edit code → replace everything with this file →
//   Deploy → paste the worker URL into the wizard.

const CF_API = 'https://api.cloudflare.com/client/v4';

const CORS_HEADERS = {
	'Access-Control-Allow-Origin': '*',
	'Access-Control-Allow-Methods': 'GET, POST, PUT, PATCH, DELETE, OPTIONS',
	'Access-Control-Allow-Headers': 'Authorization, Content-Type',
	'Access-Control-Max-Age': '86400'
};

export default {
	async fetch(request) {
		// answer CORS preflight requests
		if (request.method === 'OPTIONS') {
			return new Response(null, { status: 204, headers: CORS_HEADERS });
		}

		const url = new URL(request.url);
		const target = CF_API + url.pathname + url.search;

		const headers = new Headers();
		for (const name of ['authorization', 'content-type']) {
			const value = request.headers.get(name);
			if (value !== null) headers.set(name, value);
		}

		let response;
		try {
			response = await fetch(target, {
				method: request.method,
				headers,
				body: ['GET', 'HEAD'].includes(request.method) ? undefined : request.body
			});
		} catch (error) {
			return jsonResponse({
				success: false,
				errors: [{ message: `proxy: could not reach Cloudflare (${error.message})` }]
			}, 502);
		}

		const outHeaders = new Headers(response.headers);
		for (const [name, value] of Object.entries(CORS_HEADERS)) outHeaders.set(name, value);
		return new Response(response.body, {
			status: response.status,
			statusText: response.statusText,
			headers: outHeaders
		});
	}
};

function jsonResponse(payload, status) {
	return new Response(JSON.stringify(payload), {
		status,
		headers: { 'Content-Type': 'application/json', ...CORS_HEADERS }
	});
}
