import type { FastifyInstance } from 'fastify';
import type { PostgrestError } from '@supabase/supabase-js';
import { ApiError } from '../../errors.ts';
import { getAdminClient, getAuthContext } from '../../supabase.ts';
import { isRecord } from '../liber/types.ts';

const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const contentTypes = ['story', 'chapter', 'episode'] as const;
type EmberContentType = (typeof contentTypes)[number];

function isUuid(value: unknown): value is string {
	return typeof value === 'string' && uuidPattern.test(value);
}

function throwDatabaseError(error: PostgrestError): never {
	const statusCode =
		error.code === '28000'
			? 401
			: error.code === 'P0002'
				? 404
				: error.code === '22023'
					? 400
					: 500;
	if (statusCode === 500) {
		throw new Error('The Ember database operation failed.', { cause: error });
	}
	throw new ApiError(error.message, statusCode);
}

function firstResult<T>(rows: T[] | null, message: string): T {
	const row = rows?.[0];
	if (!row) throw new Error(message);
	return row;
}

export async function registerEmberRoutes(app: FastifyInstance): Promise<void> {
	app.get('/api/embers', async (request) => {
		const { user } = await getAuthContext(request, true);
		if (!user) throw new ApiError('Sign in to view your Ember wallet.', 401);
		const supabase = getAdminClient();
		const [walletResult, ledgerResult] = await Promise.all([
			supabase.rpc('get_ember_wallet', { p_user_id: user.id }),
			supabase.rpc('get_ember_ledger', { p_user_id: user.id })
		]);
		if (walletResult.error) throwDatabaseError(walletResult.error);
		if (ledgerResult.error) throwDatabaseError(ledgerResult.error);
		const wallet = firstResult(walletResult.data, 'The Ember wallet service returned no wallet.');
		if (!ledgerResult.data) throw new Error('The Ember wallet service returned no ledger.');
		return { balance: wallet.balance, ledger: ledgerResult.data };
	});

	app.post<{ Body: unknown }>('/api/embers', { bodyLimit: 8_000 }, async (request) => {
		const { user } = await getAuthContext(request, true);
		if (!user) throw new ApiError('Sign in to use Embers.', 401);
		const body = request.body;
		if (!isRecord(body) || typeof body.action !== 'string') {
			throw new ApiError('This Ember request is invalid.', 400);
		}
		const supabase = getAdminClient();

		if (body.action === 'unlock' || body.action === 'gift') {
			if (
				typeof body.contentType !== 'string' ||
				!contentTypes.includes(body.contentType as EmberContentType) ||
				!isUuid(body.contentId) ||
				!isUuid(body.requestId)
			) {
				throw new ApiError('The content purchase details are invalid.', 400);
			}

			if (body.action === 'unlock') {
				const { data, error } = await supabase.rpc('buy_ember_content', {
					p_user_id: user.id,
					p_content_type: body.contentType,
					p_content_id: body.contentId,
					p_request_id: body.requestId
				});
				if (error) throwDatabaseError(error);
				return { result: firstResult(data, 'The Ember purchase returned no result.') };
			}
			if (!isUuid(body.recipientUserId)) {
				throw new ApiError('The gift recipient is invalid.', 400);
			}
			const { data, error } = await supabase.rpc('gift_ember_content', {
				p_user_id: user.id,
				p_content_type: body.contentType,
				p_content_id: body.contentId,
				p_recipient_user_id: body.recipientUserId,
				p_request_id: body.requestId
			});
			if (error) throwDatabaseError(error);
			return { result: firstResult(data, 'The Ember gift returned no result.') };
		}

		if (body.action === 'tip') {
			if (
				!isUuid(body.creatorUserId) ||
				typeof body.amount !== 'number' ||
				!Number.isSafeInteger(body.amount) ||
				body.amount < 1 ||
				body.amount > 10_000 ||
				!isUuid(body.requestId)
			) {
				throw new ApiError('The creator tip details are invalid.', 400);
			}
			const { data, error } = await supabase.rpc('tip_creator_with_embers', {
				p_user_id: user.id,
				p_creator_user_id: body.creatorUserId,
				p_amount: body.amount,
				p_request_id: body.requestId
			});
			if (error) throwDatabaseError(error);
			return { result: firstResult(data, 'The Ember tip returned no result.') };
		}

		if (body.action === 'daily-reward' || body.action === 'book-reward') {
			if (!isUuid(body.requestId)) {
				throw new ApiError('The reward request identifier is invalid.', 400);
			}
			const daily = body.action === 'daily-reward';
			let sourceKey: string;
			if (daily) {
				sourceKey = new Date().toISOString().slice(0, 10);
			} else if (isUuid(body.storyId)) {
				sourceKey = body.storyId;
			} else {
				throw new ApiError('The completed story is invalid.', 400);
			}
			const { data, error } = await supabase.rpc('claim_ember_reward', {
				p_user_id: user.id,
				p_rule_key: daily ? 'daily_check_in' : 'book_completion',
				p_source_key: sourceKey,
				p_request_id: body.requestId
			});
			if (error) throwDatabaseError(error);
			return { result: firstResult(data, 'The Ember reward returned no result.') };
		}

		throw new ApiError('This Ember action is not supported.', 400);
	});
}
