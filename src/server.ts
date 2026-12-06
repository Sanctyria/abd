import { buildApp } from './app.ts';
import { config } from './config.ts';

const app = await buildApp();

try {
	await app.listen({ host: config.host, port: config.port });
} catch (cause) {
	app.log.error({ err: cause }, 'Failed to start the Arcanity API');
	process.exitCode = 1;
	await app.close();
}
