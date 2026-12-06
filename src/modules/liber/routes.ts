import type { FastifyInstance } from 'fastify';
import { config } from '../../config.ts';
import { ApiError } from '../../errors.ts';
import { getAuthContext } from '../../supabase.ts';
import { runLiberAgent } from './agent.ts';
import { isRecord, parseGuestMessages, safeSources } from './types.ts';

const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const maxMessageLength = 5000;

function requireUser(user: Awaited<ReturnType<typeof getAuthContext>>['user']) {
	if (!user) throw new ApiError('A valid sign-in session is required.', 401);
	return user;
}

function validateSavedMessages(value: unknown) {
	if (!Array.isArray(value) || value.length > 20) {
		throw new ApiError('This conversation is too long to save.', 400);
	}
	const messages: {
		role: 'user' | 'assistant';
		content: string;
		sources: ReturnType<typeof safeSources>;
	}[] = [];
	for (const message of value) {
		const role = isRecord(message) ? message.role : null;
		const content = isRecord(message) ? message.content : null;
		if (
			(role !== 'user' && role !== 'assistant') ||
			typeof content !== 'string' ||
			!content.trim() ||
			content.length > maxMessageLength
		) {
			throw new ApiError('A conversation message is invalid or too long.', 400);
		}
		messages.push({
			role,
			content: content.trim(),
			sources: isRecord(message) ? safeSources(message.sources) : []
		});
	}
	return messages;
}

export async function registerLiberRoutes(app: FastifyInstance): Promise<void> {
	app.get('/api/liber/conversations', async (request) => {
		const { supabase, user } = await getAuthContext(request, true);
		requireUser(user);
		const { data, error } = await supabase
			.from('liber_conversations')
			.select('id,title,created_at,updated_at')
			.order('updated_at', { ascending: false })
			.limit(100);
		if (error) throw error;
		return { conversations: data ?? [] };
	});

	app.post<{ Body: unknown }>('/api/liber/conversations', async (request, reply) => {
		const { supabase, user } = await getAuthContext(request, true);
		const reader = requireUser(user);
		if (!isRecord(request.body)) {
			throw new ApiError('This conversation request is invalid.', 400);
		}
		const messages = validateSavedMessages(request.body.messages ?? []);
		const firstUserMessage = messages.find((message) => message.role === 'user');
		const title = firstUserMessage
			? firstUserMessage.content.replace(/\s+/g, ' ').slice(0, 100)
			: 'New chat';
		const { data: conversation, error: createError } = await supabase
			.from('liber_conversations')
			.insert({ user_id: reader.id, title })
			.select('id,title,created_at,updated_at')
			.single();
		if (createError) throw createError;

		if (messages.length) {
			const { error: messageError } = await supabase.from('liber_messages').insert(
				messages.map((message) => ({
					conversation_id: conversation.id,
					role: message.role,
					content: message.content,
					sources: message.sources
				}))
			);
			if (messageError) {
				const { error: cleanupError } = await supabase
					.from('liber_conversations')
					.delete()
					.eq('id', conversation.id);
				if (cleanupError) {
					request.log.error(
						{ err: cleanupError, conversationId: conversation.id },
						'Failed to clean up an incomplete Liber conversation'
					);
				}
				throw messageError;
			}
		}
		return reply.code(201).send({ conversation });
	});

	app.get<{ Params: { id: string } }>('/api/liber/conversations/:id', async (request) => {
		const { supabase, user } = await getAuthContext(request, true);
		requireUser(user);
		const { id } = request.params;
		if (!uuidPattern.test(id)) {
			throw new ApiError('This conversation could not be found.', 404);
		}

		const { data: conversation, error: conversationError } = await supabase
			.from('liber_conversations')
			.select('id,title,created_at,updated_at')
			.eq('id', id)
			.maybeSingle();
		if (conversationError) throw conversationError;
		if (!conversation) throw new ApiError('This conversation could not be found.', 404);

		const { data: messages, error: messagesError } = await supabase
			.from('liber_messages')
			.select('id,role,content,sources,created_at')
			.eq('conversation_id', id)
			.order('created_at', { ascending: true })
			.limit(200);
		if (messagesError) throw messagesError;
		return {
			conversation,
			messages: (messages ?? []).map((message) => ({
				...message,
				sources: safeSources(message.sources)
			}))
		};
	});

	app.delete<{ Params: { id: string } }>('/api/liber/conversations/:id', async (request) => {
		const { supabase, user } = await getAuthContext(request, true);
		requireUser(user);
		const { id } = request.params;
		if (!uuidPattern.test(id)) {
			throw new ApiError('This conversation could not be found.', 404);
		}
		const { data, error } = await supabase
			.from('liber_conversations')
			.delete()
			.eq('id', id)
			.select('id')
			.maybeSingle();
		if (error) throw error;
		if (!data) throw new ApiError('This conversation could not be found.', 404);
		return { deleted: true };
	});

	app.post<{ Body: unknown }>(
		'/api/liber/chat',
		{ config: { rateLimit: { max: 12, timeWindow: 60_000 } } },
		async (request, reply) => {
			const context = await getAuthContext(request);
			if (!config.openRouterApiKey) {
				throw new ApiError('Liber is not configured on the server yet.', 503);
			}
			if (!isRecord(request.body)) {
				throw new ApiError('This chat request is invalid.', 400);
			}
			let conversationId: string | null = null;
			let userMessage = '';
			let messages: { role: 'user' | 'assistant'; content: string }[];

			if (context.user) {
				if (
					typeof request.body.conversationId !== 'string' ||
					!uuidPattern.test(request.body.conversationId)
				) {
					throw new ApiError('Start a saved conversation before sending a message.', 400);
				}
				if (
					typeof request.body.message !== 'string' ||
					!request.body.message.trim() ||
					request.body.message.length > maxMessageLength
				) {
					throw new ApiError('A chat message is invalid or too long.', 400);
				}
				conversationId = request.body.conversationId;
				userMessage = request.body.message.trim();

				const { data: conversation, error: conversationError } = await context.supabase
					.from('liber_conversations')
					.select('id,title')
					.eq('id', conversationId)
					.maybeSingle();
				if (conversationError) throw conversationError;
				if (!conversation) {
					throw new ApiError('This conversation could not be found.', 404);
				}

				const { error: insertError } = await context.supabase.from('liber_messages').insert({
					conversation_id: conversationId,
					role: 'user',
					content: userMessage
				});
				if (insertError) throw insertError;

				if (conversation.title === 'New chat') {
					const title = userMessage.replace(/\s+/g, ' ').slice(0, 100);
					const { error: titleError } = await context.supabase
						.from('liber_conversations')
						.update({ title })
						.eq('id', conversationId);
					if (titleError) throw titleError;
				}

				const { data, error: historyError } = await context.supabase
					.from('liber_messages')
					.select('role,content')
					.eq('conversation_id', conversationId)
					.order('created_at', { ascending: false })
					.limit(20);
				if (historyError) throw historyError;
				messages = (data ?? []).reverse();
			} else {
				messages = parseGuestMessages(request.body.messages);
			}

			const controller = new AbortController();
			let disconnected = false;
			reply
				.header('Cache-Control', 'no-cache, no-transform')
				.header('Content-Type', 'text/event-stream; charset=utf-8')
				.header('X-Accel-Buffering', 'no');
			reply.hijack();
			reply.raw.writeHead(200);
			reply.raw.on('close', () => {
				if (!reply.raw.writableEnded) {
					disconnected = true;
					controller.abort();
				}
			});

			const send = (name: string, value: unknown) => {
				if (disconnected || reply.raw.destroyed || reply.raw.writableEnded) return;
				reply.raw.write(`event: ${name}\ndata: ${JSON.stringify(value)}\n\n`);
			};
			void runLiberAgent(context.supabase, messages, {
				onToken: (text) => send('token', { text }),
				signal: controller.signal
			})
				.then(async ({ content, sources }) => {
					let messageId: string | null = null;
					if (context.user && conversationId) {
						const { data: savedMessage, error } = await context.supabase
							.from('liber_messages')
							.insert({
								conversation_id: conversationId,
								role: 'assistant',
								content,
								sources
							})
							.select('id')
							.single();
						if (error) throw error;
						messageId = savedMessage.id;
					}
					send('sources', { sources });
					send('done', { conversationId, messageId });
				})
				.catch((cause: unknown) => {
					if (disconnected || controller.signal.aborted) return;
					if (cause instanceof ApiError) {
						send('error', { message: cause.message });
					} else {
						request.log.error({ err: cause }, 'Liber response processing failed');
						send('error', {
							message: 'Liber could not finish that reply. Please try again.'
						});
					}
				})
				.finally(() => {
					if (!reply.raw.destroyed && !reply.raw.writableEnded) reply.raw.end();
				});
			return reply;
		}
	);
}
