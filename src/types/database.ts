import type { Json } from './json.ts';

type Table<Row, Insert, Update> = {
	Row: Row;
	Insert: Insert;
	Update: Update;
	Relationships: [];
};

type Function<Args, Returns> = { Args: Args; Returns: Returns };

type StoryRow = {
	id: string;
	slug: string;
	title: string;
	synopsis: string;
	format: string;
	content_mode: 'text' | 'audio' | 'text_audio';
	author_id: string;
	status: string;
};

export type Database = {
	__InternalSupabase: { PostgrestVersion: '17.1' };
	public: {
		Tables: {
			authors: Table<
				{
					id: string;
					slug: string;
					display_name: string;
					bio: string | null;
				},
				never,
				never
			>;
			collections: Table<
				{
					slug: string;
					title: string;
					description: string;
					tags: string[];
					status: string;
				},
				never,
				never
			>;
			communities: Table<{ slug: string; name: string; description: string }, never, never>;
			liber_conversations: Table<
				{
					id: string;
					title: string;
					created_at: string;
					updated_at: string;
					user_id: string;
				},
				{ user_id: string; title?: string },
				{ title?: string }
			>;
			liber_messages: Table<
				{
					id: string;
					conversation_id: string;
					role: 'user' | 'assistant';
					content: string;
					sources: Json;
					created_at: string;
				},
				{
					conversation_id: string;
					role: 'user' | 'assistant';
					content: string;
					sources?: Json;
				},
				never
			>;
			stories: Table<StoryRow, never, never>;
		};
		Views: { [_ in never]: never };
		Functions: {
			buy_ember_content: Function<
				{
					p_user_id: string;
					p_content_type: string;
					p_content_id: string;
					p_request_id: string;
				},
				{ balance: number; already_unlocked: boolean }[]
			>;
			claim_ember_reward: Function<
				{
					p_user_id: string;
					p_rule_key: string;
					p_source_key: string;
					p_request_id: string;
				},
				{ balance: number; already_claimed: boolean }[]
			>;
			get_ember_ledger: Function<
				{ p_user_id: string },
				{
					id: string;
					amount_delta: number;
					entry_type: string;
					created_at: string;
					transaction_kind: string;
					target_type: string | null;
					target_id: string | null;
					recipient_user_id: string | null;
				}[]
			>;
			get_ember_wallet: Function<{ p_user_id: string }, { balance: number }[]>;
			gift_ember_content: Function<
				{
					p_user_id: string;
					p_content_type: string;
					p_content_id: string;
					p_recipient_user_id: string;
					p_request_id: string;
				},
				{ balance: number }[]
			>;
			tip_creator_with_embers: Function<
				{
					p_user_id: string;
					p_creator_user_id: string;
					p_amount: number;
					p_request_id: string;
				},
				{ balance: number }[]
			>;
		};
		Enums: { [_ in never]: never };
		CompositeTypes: { [_ in never]: never };
	};
};
