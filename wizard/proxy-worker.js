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

// friendly page shown when someone opens the worker URL in a browser
const LANDING_HTML = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Zamn proxy worker</title>
<style>
body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;background:linear-gradient(135deg,#09090b,#230d11);color:#d4d4d8;font-family:system-ui,sans-serif}
.card{max-width:560px;margin:1rem;padding:2rem;border:1px solid #ef444436;border-radius:1.25rem;background:rgba(24,24,27,.55);line-height:1.7}
h1{color:#fafafa;font-size:1.3rem;margin:0 0 .8rem}
code{background:#09090bcc;border:1px solid #3f3f46;border-radius:.35rem;padding:.1rem .4rem;font-size:.85em}
.ok{color:#3fb950}
a{color:#f87171}
</style>
</head>
<body>
<div class="card">
<h1>🔴 Zamn proxy worker is running</h1>
<p>This worker is healthy: it relays requests to the <code>api.cloudflare.com</code> API.</p>
<p>Now copy this page's URL, paste it into the <b>Proxy worker URL</b> field of the
<a href="https://yasinbeigyyasin.github.io/BPB-Worker-Panel/">Zamn Deploy Wizard</a>,
add your Cloudflare API token and press <b>Verify &amp; continue</b>.</p>
<p class="ok">✔ Nothing else to do here — the wizard talks to this worker on specific API paths, not to this page.</p>
</div>
</body>
</html>`;

export default {
	async fetch(request) {
		// answer CORS preflight requests
		if (request.method === 'OPTIONS') {
			return new Response(null, { status: 204, headers: CORS_HEADERS });
		}

		const url = new URL(request.url);

		// opening the worker root in a browser: show a status page instead
		// of forwarding a route-less request to the Cloudflare API.
		// CORS headers are included so the wizard can probe this page.
		if (url.pathname === '/' || url.pathname === '') {
			return new Response(LANDING_HTML, {
				headers: { 'Content-Type': 'text/html; charset=utf-8', ...CORS_HEADERS }
			});
		}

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
