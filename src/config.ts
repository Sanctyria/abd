function required(name: string): string {
	const value = process.env[name]?.trim();
	if (!value) throw new Error(`Missing required API environment variable: ${name}`);
	return value;
}

function url(name: string, value: string): string {
	try {
		const parsed = new URL(value);
		if (!['http:', 'https:'].includes(parsed.protocol)) throw new Error();
		return parsed.origin;
	} catch {
		throw new Error(`${name} must be an absolute HTTP(S) URL.`);
	}
}

function validateRedisUrl(value: string): string {
	try {
		const parsed = new URL(value);
		if (!['redis:', 'rediss:'].includes(parsed.protocol)) throw new Error();
		return value;
	} catch {
		throw new Error('REDIS_URL must use the redis:// or rediss:// protocol.');
	}
}

const port = Number(process.env.PORT ?? 3001);
if (!Number.isInteger(port) || port < 1 || port > 65535) {
	throw new Error('PORT must be an integer from 1 to 65535.');
}

const origins = (process.env.CORS_ORIGINS ?? 'http://localhost:5173')
	.split(',')
	.map((origin) => origin.trim())
	.filter(Boolean);
if (!origins.length || origins.includes('*')) {
	throw new Error('CORS_ORIGINS must contain explicit Web origins; wildcards are not allowed.');
}
const corsOrigins = origins.map((origin) => url('CORS_ORIGINS entry', origin));

const nodeEnv = process.env.NODE_ENV ?? 'development';
const redisUrl = process.env.REDIS_URL?.trim() || null;
if (nodeEnv === 'production' && !redisUrl) {
	throw new Error('REDIS_URL is required in production for distributed API rate limits.');
}
if (redisUrl) validateRedisUrl(redisUrl);

export const config = {
	host: process.env.HOST?.trim() || '0.0.0.0',
	port,
	nodeEnv,
	corsOrigins,
	supabaseUrl: url('SUPABASE_URL', required('SUPABASE_URL')),
	supabaseAnonKey: required('SUPABASE_ANON_KEY'),
	supabaseServiceRoleKey: required('SUPABASE_SERVICE_ROLE_KEY'),
	openRouterApiKey: process.env.OPENROUTER_API_KEY?.trim() || '',
	liberModel: process.env.LIBER_MODEL?.trim() || 'openai/gpt-4o-mini',
	redisUrl
} as const;
