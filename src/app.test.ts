import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';

process.env.SUPABASE_URL = 'https://arcanity-test.supabase.co';
process.env.SUPABASE_ANON_KEY = 'test-anon-key';
process.env.SUPABASE_SERVICE_ROLE_KEY = 'test-service-role-key';
process.env.CORS_ORIGINS = 'http://localhost:5173';
process.env.OPENROUTER_API_KEY = 'test-openrouter-key';
process.env.NODE_ENV = 'test';

const { buildApp } = await import('./app.ts');
const { createClient } = await import('@supabase/supabase-js');
const { runLiberAgent } = await import('./modules/liber/agent.ts');

let app: Awaited<ReturnType<typeof buildApp>>;

before(async () => {
	app = await buildApp();
});

after(async () => {
	await app.close();
});

test('health endpoint responds without authentication', async () => {
	const response = await app.inject({ method: 'GET', url: '/healthz' });
	assert.equal(response.statusCode, 200);
	assert.deepEqual(response.json(), { status: 'ok' });
});

test('CORS allows configured Web origin and rejects other origins', async () => {
	const accepted = await app.inject({
		method: 'OPTIONS',
		url: '/api/embers',
		headers: {
			origin: 'http://localhost:5173',
			'access-control-request-method': 'GET'
		}
	});
	assert.equal(accepted.headers['access-control-allow-origin'], 'http://localhost:5173');

	const rejected = await app.inject({
		method: 'OPTIONS',
		url: '/api/embers',
		headers: {
			origin: 'https://untrusted.example',
			'access-control-request-method': 'GET'
		}
	});
	assert.equal(rejected.headers['access-control-allow-origin'], undefined);
});

test('private routes require a Supabase bearer token', async () => {
	const response = await app.inject({ method: 'GET', url: '/api/embers' });
	assert.equal(response.statusCode, 401);
	assert.equal(response.json().error, 'A valid sign-in session is required.');
});

test('guest Liber chat validates request shape before contacting providers', async () => {
	const response = await app.inject({
		method: 'POST',
		url: '/api/liber/chat',
		payload: { messages: [] }
	});
	assert.equal(response.statusCode, 400);
	assert.match(response.json().error, /temporary chat/i);
});

test('Liber includes a bounded provider error detail for chat failures', async () => {
	const originalFetch = globalThis.fetch;
	globalThis.fetch = async () =>
		new Response(JSON.stringify({ error: { message: 'No endpoints found for this model.' } }), {
			status: 404,
			headers: { 'Content-Type': 'application/json' }
		});

	try {
		const supabase = createClient('https://arcanity-test.supabase.co', 'test-anon-key');
		await assert.rejects(
			runLiberAgent(supabase, [{ role: 'user', content: 'Hello' }], { onToken: () => {} }),
			/returned 404: No endpoints found for this model\./
		);
	} finally {
		globalThis.fetch = originalFetch;
	}
});
