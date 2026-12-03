'use strict';
// Zamn Panel — Deploy Wizard (fully client-side)
// Talks only to the Cloudflare API with the token the user pastes here.
// Deploys the pre-built Zamn worker (served next to this page as ./worker.js,
// rebuilt automatically by GitHub Actions on every push).

const $ = (id) => document.getElementById(id);

const state = {
    proxyUrl: '',
    token: '',
    accountId: '',
    accountName: '',
    email: '',
    subdomain: '',
    nameFree: null
};

// ---------- step 1 : proxy worker ----------
// Restore a previously used proxy URL
try {
    const saved = localStorage.getItem('zamnProxyUrl');
    if (saved) {
        state.proxyUrl = saved;
        $('proxyUrl').value = saved;
    }
} catch { /* storage unavailable */ }

// Show the proxy worker source with a copy button
fetch(new URL('proxy-worker.js', window.location.href), { cache: 'no-store' })
    .then(response => response.text())
    .then(code => { $('proxyCode').textContent = code; })
    .catch(() => { $('proxyCode').textContent = '// could not load proxy-worker.js — refresh the page'; });

$('copyProxyBtn').addEventListener('click', async () => {
    const button = $('copyProxyBtn');
    try {
        await navigator.clipboard.writeText($('proxyCode').textContent);
        button.textContent = '✔ copied';
    } catch {
        button.textContent = 'press Ctrl+C';
    }
    setTimeout(() => { button.textContent = 'copy code'; }, 1600);
});

// never fail silently: surface unexpected script errors in step 1
window.addEventListener('error', (event) => {
    const status = document.getElementById('stepStatus');
    if (status) {
        status.textContent = `✖ Script error: ${event.message}`;
        status.className = 'statusline err';
    }
});

window.addEventListener('unhandledrejection', (event) => {
    const status = document.getElementById('stepStatus');
    const reason = event.reason;
    if (status && reason) {
        status.textContent = `✖ Unexpected error: ${reason.message || reason}`;
        status.className = 'statusline err';
    }
});

// ---------- helpers ----------
function log(message, cls = '') {
    const el = $('log');
    el.classList.remove('hidden');
    const line = document.createElement('div');
    if (cls) line.className = cls;
    line.textContent = message;
    el.appendChild(line);
    el.scrollTop = el.scrollHeight;

    // mirror the latest line next to the action button so feedback
    // is always visible where the user is looking
    const status = $('stepStatus');
    if (status) {
        status.textContent = message;
        status.className = `statusline ${cls}`;
    }
}

function unlock(stepId) {
    $(stepId).classList.remove('locked');
}

function randString(charset, min, max) {
    const length = Math.floor(Math.random() * (max - min + 1)) + min;
    let out = '';
    for (let i = 0; i < length; i++) out += charset.charAt(Math.floor(Math.random() * charset.length));
    return out;
}

const PATH_CHARSET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
const PASS_CHARSET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789!@$&*_-+;:,.';

async function api(path, { method = 'GET', body, json, label = '' } = {}) {
    if (!state.proxyUrl) {
        throw new Error('set the proxy worker URL first (step 1).');
    }
    const headers = { Authorization: `Bearer ${state.token}` };
    let payload = body;
    if (json !== undefined) {
        headers['Content-Type'] = 'application/json';
        payload = JSON.stringify(json);
    }

    const where = label ? `${label}: ` : '';
    const base = state.proxyUrl.replace(/\/+$/, '');
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 25000);
    let res;
    try {
        res = await fetch(base + path, { method, headers, body: payload, signal: ctrl.signal });
    } catch (error) {
        if (error && error.name === 'AbortError') {
            throw new Error(`${where}the request timed out after 25 seconds — press the button again to retry.`);
        }
        throw new Error(
            `${where}could not reach your proxy worker (${error.message}). ` +
            'Check that the proxy URL is correct, that the worker was deployed, ' +
            'and that your browser can open the worker URL directly.'
        );
    } finally {
        clearTimeout(timer);
    }
    let data = {};
    try { data = await res.json(); } catch { /* empty body */ }

    // a Cloudflare API answer always contains "success"; anything else means
    // the URL is not the Zamn proxy worker (e.g. the default hello-world code)
    if (data.success === undefined && data.errors === undefined) {
        const error = new Error(
            `${where}the response is not from the Cloudflare API — did you paste the Zamn proxy code into the worker and press Deploy?`
        );
        error.status = res.status;
        throw error;
    }

    if (!res.ok || data.success === false) {
        const message = (data.errors || []).map(e => e.message).join(' • ') || `HTTP ${res.status} on ${path}`;
        const error = new Error(where + message);
        error.status = res.status;
        throw error;
    }
    return data.result;
}

// ---------- proxy identity check ----------
// Makes sure the URL really points at a running Zamn proxy worker (and not
// the hello-world template, a wrong file pasted into the worker, or an
// unreachable URL) before spending the user's token on a real request.
async function probeProxy() {
    const base = state.proxyUrl.replace(/\/+$/, '');
    // 1) the root: current proxy code answers with a landing page (CORS-enabled)
    try {
        const res = await fetch(base + '/', { cache: 'no-store' });
        const text = await res.text();
        if (text.includes('Zamn proxy worker is running')) return;
    } catch { /* blocked or broken root — fall through to the path probe */ }
    // 2) any API path: a running proxy relays it to Cloudflare and adds CORS
    //    headers, so even an auth-less answer is readable here
    try {
        const res = await fetch(base + '/user/tokens/verify', { cache: 'no-store' });
        const data = await res.json();
        if (data && data.success === false) return; // relay works (older proxy version)
    } catch { /* fall through */ }
    throw new Error(
        'the worker at this URL is not running the Zamn proxy code. ' +
        'Open the URL in your browser to see what it returns, then in the Cloudflare dashboard: ' +
        'Workers & Pages → your worker → Edit code → select all → delete → paste the exact contents ' +
        'of proxy-worker.js → Deploy.'
    );
}

// ---------- step 1 : token ----------
$('togglePassword').addEventListener('click', () => {
    const input = $('apiToken');
    input.type = input.type === 'password' ? 'text' : 'password';
});

$('verifyBtn').addEventListener('click', async () => {
    state.proxyUrl = $('proxyUrl').value.trim();
    if (!/^https:\/\/[^\s/]+\.[^\s/]+/i.test(state.proxyUrl)) {
        log('✖ Proxy worker URL must be a valid https:// URL — e.g. https://zamn-proxy.your-subdomain.workers.dev', 'err');
        return;
    }
    state.token = $('apiToken').value.trim();
    if (!state.token) {
        log('✖ Please paste your Cloudflare API token.', 'err');
        return;
    }
    try { localStorage.setItem('zamnProxyUrl', state.proxyUrl); } catch { /* storage unavailable */ }

    const btn = $('verifyBtn');
    const originalLabel = btn.innerHTML;
    btn.disabled = true;
    btn.textContent = 'Verifying…';
    $('log').innerHTML = '';
    log(`Using proxy: ${state.proxyUrl}`);
    log('Verifying API token…');

    try {
        await probeProxy();
        const verification = await api('/user/tokens/verify', { label: 'Token check' });
        if (verification.status !== 'active') throw new Error(`Token status is "${verification.status}".`);
        log('✔ Token is active.', 'ok');

        const accounts = await api('/accounts', { label: 'Account list' });
        if (!accounts?.length) throw new Error('This token cannot see any Cloudflare account.');
        state.accountList = accounts;

        const select = $('accountSelect');
        select.innerHTML = '';
        for (const account of accounts) {
            const option = document.createElement('option');
            option.value = account.id;
            option.textContent = `${account.name} (${account.id.slice(0, 8)}…)`;
            select.appendChild(option);
        }
        await selectAccount(accounts[0]);
        log(`✔ ${accounts.length} account(s) available.`, 'ok');

        try {
            state.email = (await api('/user', { label: 'User details' })).email || '';
        } catch {
            state.email = '';
            log('⚠ Could not read user email (optional scope missing) — continuing.', 'warn');
        }
        $('accountEmail').value = state.email || '—';

        unlock('step-2');
        unlock('step-3');
        unlock('step-4');
        log('✔ Connected! Continue with step 2 below.', 'ok');
        $('step-2').scrollIntoView({ behavior: 'smooth', block: 'center' });
    } catch (error) {
        log(`✖ ${error.message}`, 'err');
    } finally {
        btn.disabled = false;
        btn.innerHTML = originalLabel;
    }
});

$('accountSelect').addEventListener('change', async (event) => {
    const account = state.accountList?.find(a => a.id === event.target.value);
    if (account) await selectAccount(account);
});

async function selectAccount(account) {
    state.accountId = account.id;
    state.accountName = account.name;
    state.subdomain = '';
    $('subdomain').value = '';
    await loadSubdomain();
    await checkName();
}

// ---------- step 2 : subdomain & name ----------
async function loadSubdomain() {
    try {
        const result = await api(`/accounts/${state.accountId}/workers/subdomain`, { label: 'Subdomain lookup' });
        state.subdomain = `${result.subdomain}.workers.dev`;
        $('subdomain').value = state.subdomain;
        $('createSubBtn').classList.add('hidden');
    } catch {
        state.subdomain = '';
        $('subdomain').value = '';
        $('createSubBtn').classList.remove('hidden');
        log('⚠ This account has no workers.dev subdomain yet — generate one or type it manually.', 'warn');
    }
}

$('createSubBtn').addEventListener('click', async () => {
    const btn = $('createSubBtn');
    btn.disabled = true;
    for (let attempt = 1; attempt <= 3; attempt++) {
        try {
            const result = await api(`/accounts/${state.accountId}/workers/subdomain`, {
                method: 'PUT',
                json: { subdomain: randString('abcdefghijklmnopqrstuvwxyz0123456789', 8, 14) }
            });
            state.subdomain = `${result.subdomain}.workers.dev`;
            $('subdomain').value = state.subdomain;
            btn.classList.add('hidden');
            log(`✔ workers.dev subdomain created: ${state.subdomain}`, 'ok');
            return;
        } catch (error) {
            log(`⚠ Subdomain attempt ${attempt} failed: ${error.message}`, 'warn');
        }
    }
    log('✖ Could not create a subdomain automatically — type it manually if you have one.', 'err');
    btn.disabled = false;
});

$('subdomain').addEventListener('input', (event) => {
    state.subdomain = event.target.value.trim();
});

$('workerName').addEventListener('input', () => {
    state.nameFree = null;
    $('nameStatus').textContent = '';
    $('nameStatus').className = 'status';
});

$('workerName').addEventListener('blur', checkName);

async function checkName() {
    const name = $('workerName').value.trim();
    const status = $('nameStatus');
    state.nameFree = null;

    if (!/^[a-z0-9][a-z0-9-]{1,46}[a-z0-9]$/.test(name)) {
        status.textContent = 'lowercase letters, digits, dashes';
        status.className = 'status err';
        return;
    }
    if (!state.accountId) return;

    status.textContent = 'checking…';
    status.className = 'status';
    try {
        await api(`/accounts/${state.accountId}/workers/scripts/${name}`, { label: 'Name check' });
        status.textContent = 'name taken — pick another';
        status.className = 'status err';
    } catch (error) {
        if (error.status === 404) {
            status.textContent = '✔ available';
            status.className = 'status ok';
            state.nameFree = true;
        } else {
            status.textContent = `⚠ ${error.message}`;
            status.className = 'status warn';
        }
    }
}

// ---------- step 3 : credentials ----------
function regenerate(kind) {
    if (kind === 'uuid') $('uuid').value = crypto.randomUUID();
    if (kind === 'pass') $('trPass').value = randString(PASS_CHARSET, 16, 20);
    if (kind === 'path') $('securePath').value = randString(PATH_CHARSET, 12, 16);
}

document.querySelectorAll('[data-rand]').forEach(button =>
    button.addEventListener('click', () => regenerate(button.dataset.rand))
);

regenerate('uuid');
regenerate('pass');
regenerate('path');

// ---------- step 4 : deploy ----------
$('deployBtn').addEventListener('click', deploy);

async function deploy() {
    const btn = $('deployBtn');
    const name = $('workerName').value.trim();
    const subdomain = $('subdomain').value.trim();
    const uuid = $('uuid').value.trim();
    const trPass = $('trPass').value.trim();
    const securePath = $('securePath').value.trim();

    if (!/^[a-z0-9][a-z0-9-]{1,46}[a-z0-9]$/.test(name)) return log('✖ Invalid worker name.', 'err');
    if (!subdomain.includes('.workers.dev')) return log('✖ Workers.dev subdomain must look like your-sub.workers.dev', 'err');
    if (!uuid || !trPass || !securePath) return log('✖ Credentials must not be empty.', 'err');

    // deploying a panel worker under the proxy's own name would overwrite
    // (and kill) the proxy — refuse instead of destroying the connection
    let proxyWorkerName = '';
    try { proxyWorkerName = new URL(state.proxyUrl).hostname.split('.')[0]; } catch { /* ignore */ }
    if (proxyWorkerName && proxyWorkerName === name) {
        return log('✖ The panel worker name must differ from the proxy worker name — deploying now would overwrite your proxy. Change the worker name in step 2 (or create a second worker for the proxy).', 'err');
    }

    btn.disabled = true;
    $('log').innerHTML = '';
    unlock('step-4');

    try {
        log('① Creating KV namespace…');
        const kv = await api(`/accounts/${state.accountId}/storage/kv/namespaces`, {
            method: 'POST',
            json: { title: `zamn-${name}-${Date.now()}` },
            label: 'KV namespace'
        });
        log(`✔ KV namespace created (${kv.id}).`, 'ok');

        log('② Fetching latest Zamn worker bundle…');
        let scriptText;
        try {
            const bundleResponse = await fetch(new URL('worker.js', window.location.href), { cache: 'no-store' });
            if (!bundleResponse.ok) throw new Error(`Could not fetch worker.js (HTTP ${bundleResponse.status}).`);
            scriptText = await bundleResponse.text();
        } catch (error) {
            throw new Error(`could not download worker.js from this site (${error.message}). Reload the page and try again.`);
        }
        log(`✔ Bundle loaded (${(scriptText.length / 1024).toFixed(0)} KB).`, 'ok');

        const embededSettings = {
            accID: state.accountId,
            accEmail: state.email,
            apiToken: state.token,
            vlUUID: uuid,
            trPass,
            securePath,
            proxyIpMode: 'proxyip',
            proxyIPs: $('proxyIPs').value.split('\n').map(line => line.trim()).filter(Boolean),
            prefixes: [],
            fallback: $('fallback').value.trim(),
            dohUrl: $('dohUrl').value.trim(),
            mainDomain: `${name}.${subdomain}`
        };

        const finalScript = [
            '// Zamn Panel — deployed by Zamn Deploy Wizard',
            `// Build: ${new Date().toISOString()}`,
            '// @ts-nocheck',
            `const EMBEDED_SETTINGS = ${JSON.stringify(embededSettings)};`,
            scriptText
        ].join('\n');

        log('③ Uploading worker script (module + KV binding)…');
        const metadata = {
            main_module: 'worker.js',
            compatibility_date: new Date().toISOString().slice(0, 10),
            compatibility_flags: ['nodejs_compat'],
            bindings: [{ type: 'kv_namespace', name: 'kv', namespace_id: kv.id }]
        };
        const form = new FormData();
        form.append('metadata', new Blob([JSON.stringify(metadata)], { type: 'application/json' }));
        form.append('worker.js', new Blob([finalScript], { type: 'application/javascript+module' }), 'worker.js');
        await api(`/accounts/${state.accountId}/workers/scripts/${name}`, { method: 'PUT', body: form, label: 'Worker upload' });
        log('✔ Worker uploaded.', 'ok');

        log('④ Enabling workers.dev subdomain…');
        await api(`/accounts/${state.accountId}/workers/scripts/${name}/subdomain`, {
            method: 'POST',
            json: { enabled: true, previews_enabled: true },
            label: 'Enable workers.dev'
        });
        log('✔ workers.dev enabled.', 'ok');

        log('⑤ Verifying the uploaded script…');
        try {
            const verifyRes = await fetch(
                `${state.proxyUrl.replace(/\/+$/, '')}/accounts/${state.accountId}/workers/scripts/${name}/content`,
                { headers: { Authorization: `Bearer ${state.token}` } }
            );
            const uploaded = await verifyRes.text();
            if (!verifyRes.ok) throw new Error(`HTTP ${verifyRes.status}`);
            if (uploaded.length !== finalScript.length) {
                throw new Error(`length mismatch (uploaded ${uploaded.length}, expected ${finalScript.length})`);
            }
            log('✔ Uploaded script verified intact.', 'ok');
        } catch (error) {
            log(`⚠ Could not verify the uploaded script: ${error.message}`, 'warn');
        }

        log('🎉 Zamn Panel deployed successfully!', 'ok');
        showResult(name, subdomain, securePath);
    } catch (error) {
        log(`✖ ${error.message}`, 'err');
    } finally {
        btn.disabled = false;
    }
}

// ---------- step 5 : result ----------
function showResult(name, subdomain, securePath) {
    const origin = `https://${name}.${subdomain}`;
    $('panelLink').href = `${origin}/${securePath}/panel`;

    const links = $('subLinks');
    links.innerHTML = '';
    const entries = [
        ['Raw subscription (v2rayNG / N / Streisand)', `${origin}/${securePath}/sub/raw?app=xray`],
        ['Normal (Xray core)', `${origin}/${securePath}/sub/normal?app=xray`],
        ['Normal (sing-box)', `${origin}/${securePath}/sub/normal?app=sing-box`],
        ['Normal (Clash)', `${origin}/${securePath}/sub/normal?app=clash`],
        ['Fragment (Xray core)', `${origin}/${securePath}/sub/fragment?app=xray`],
        ['Warp', `${origin}/${securePath}/sub/warp?app=xray`],
        ['Warp Pro (Clash)', `${origin}/${securePath}/sub/warp-pro?app=clash`]
    ];

    for (const [label, url] of entries) {
        const row = document.createElement('div');
        row.className = 'sublink';

        const code = document.createElement('code');
        code.textContent = url;
        code.title = label;

        const copy = document.createElement('button');
        copy.type = 'button';
        copy.className = 'btn ghost';
        copy.textContent = 'copy';
        copy.addEventListener('click', async () => {
            await navigator.clipboard.writeText(url);
            copy.textContent = '✔';
            setTimeout(() => { copy.textContent = 'copy'; }, 1500);
        });

        row.append(code, copy);
        links.appendChild(row);
    }

    unlock('step-5');
    $('step-5').scrollIntoView({ behavior: 'smooth', block: 'center' });
}
