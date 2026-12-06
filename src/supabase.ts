import { createClient, type SupabaseClient, type User } from '@supabase/supabase-js';
import type { FastifyRequest } from 'fastify';
import { config } from './config.ts';
import { ApiError } from './errors.ts';
import type { Database } from './types/database.ts';

export type AuthContext = {
	supabase: SupabaseClient<Database>;
	user: User | null;
};

export function createUserClient(accessToken?: string): SupabaseClient<Database> {
	return createClient<Database>(config.supabaseUrl, config.supabaseAnonKey, {
		auth: {
			autoRefreshToken: false,
			detectSessionInUrl: false,
			persistSession: false
		},
		...(accessToken ? { global: { headers: { Authorization: `Bearer ${accessToken}` } } } : {})
	});
}

export async function getAuthContext(
	request: FastifyRequest,
	required = false
): Promise<AuthContext> {
	const authorization = request.headers.authorization;
	if (!authorization) {
		if (required) throw new ApiError('A valid sign-in session is required.', 401);
		return { supabase: createUserClient(), user: null };
	}

	const match = authorization.match(/^Bearer\s+([^\s]+)$/i);
	const token = match?.[1];
	if (!token || token.length > 8192) {
		throw new ApiError('A valid sign-in session is required.', 401);
	}

	try {
		const supabase = createUserClient(token);
		const { data, error } = await supabase.auth.getUser(token);
		if (error || !data.user) throw new ApiError('A valid sign-in session is required.', 401);
		return { supabase, user: data.user };
	} catch (cause) {
		if (cause instanceof ApiError) throw cause;
		throw new ApiError('Authentication service is temporarily unavailable.', 503);
	}
}

let adminClient: SupabaseClient<Database> | undefined;

export function getAdminClient(): SupabaseClient<Database> {
	adminClient ??= createClient<Database>(config.supabaseUrl, config.supabaseServiceRoleKey, {
		auth: {
			autoRefreshToken: false,
			detectSessionInUrl: false,
			persistSession: false
		}
	});
	return adminClient;
}
