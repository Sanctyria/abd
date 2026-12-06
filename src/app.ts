import cors from '@fastify/cors';
import helmet from '@fastify/helmet';
import rateLimit from '@fastify/rate-limit';
import Fastify, { type FastifyInstance } from 'fastify';
import { Redis } from 'ioredis';
import { config } from './config.ts';
import { ApiError } from './errors.ts';
import { registerEmberRoutes } from './modules/ember/routes.ts';
import { registerLiberRoutes } from './modules/liber/routes.ts';
import { registerHealthRoutes } from './routes/health.ts';

export async function buildApp(): Promise<FastifyInstance> {
	const app = Fastify({
		bodyLimit: 64_000,
		logger: true,
		trustProxy: config.nodeEnv === 'production'
	});

	const redis = config.redisUrl
		? new Redis(config.redisUrl, { lazyConnect: true, maxRetriesPerRequest: 1 })
		: undefined;
	if (redis) {
		await redis.connect();
		app.addHook('onClose', async () => {
			await redis.quit();
		});
	}

	await app.register(helmet, {
		contentSecurityPolicy: false,
		crossOriginResourcePolicy: { policy: 'cross-origin' }
	});
	await app.register(cors, {
		origin: config.corsOrigins,
		methods: ['GET', 'POST', 'DELETE', 'OPTIONS'],
		allowedHeaders: ['Authorization', 'Content-Type'],
		maxAge: 600
	});
	await app.register(rateLimit, {
		global: true,
		max: 120,
		timeWindow: 60_000,
		...(redis ? { redis } : {})
	});

	app.setErrorHandler((cause, request, reply) => {
		if (cause instanceof ApiError) {
			return reply.code(cause.statusCode).send({ error: cause.message });
		}
		if (typeof cause === 'object' && cause !== null && 'statusCode' in cause) {
			const statusCode = Number(cause.statusCode);
			if (statusCode >= 400 && statusCode < 500) {
				const message =
					statusCode === 429 ? 'Too many requests. Please try again shortly.' : 'Invalid request.';
				return reply.code(statusCode).send({ error: message });
			}
		}
		request.log.error({ err: cause }, 'Unhandled API request error');
		return reply.code(500).send({ error: 'The API request could not be completed.' });
	});

	await registerHealthRoutes(app);
	await registerLiberRoutes(app);
	await registerEmberRoutes(app);
	return app;
}
