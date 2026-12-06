import { ApiError } from '../../errors.ts';

export type LiberSource = {
	kind: 'book' | 'author' | 'community' | 'collection' | 'help';
	title: string;
	href: string;
	summary: string;
};

export type LiberMessage = {
	role: 'user' | 'assistant';
	content: string;
};

export function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function safeSources(value: unknown): LiberSource[] {
	if (!Array.isArray(value)) return [];
	return value.filter(
		(source): source is LiberSource =>
			isRecord(source) &&
			['book', 'author', 'community', 'collection', 'help'].includes(String(source.kind)) &&
			typeof source.title === 'string' &&
			typeof source.href === 'string' &&
			source.href.startsWith('/') &&
			!source.href.startsWith('//') &&
			typeof source.summary === 'string'
	);
}

export function parseGuestMessages(value: unknown): LiberMessage[] {
	if (!Array.isArray(value) || value.length < 1 || value.length > 20) {
		throw new ApiError(
			'This temporary chat is too long. Start a new conversation to continue.',
			400
		);
	}
	const messages: LiberMessage[] = [];
	for (const message of value) {
		const role = isRecord(message) ? message.role : null;
		const content = isRecord(message) ? message.content : null;
		if (
			(role !== 'user' && role !== 'assistant') ||
			typeof content !== 'string' ||
			!content.trim() ||
			content.length > 5000
		) {
			throw new ApiError('A chat message is invalid or too long.', 400);
		}
		messages.push({ role, content: content.trim() });
	}
	if (messages.at(-1)?.role !== 'user') {
		throw new ApiError('Send a message to continue this chat.', 400);
	}
	return messages;
}
