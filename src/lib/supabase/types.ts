export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[]

export type Database = {
  // Allows to automatically instantiate createClient with right options
  // instead of createClient<Database, { PostgrestVersion: 'XX' }>(URL, KEY)
  __InternalSupabase: {
    PostgrestVersion: "14.5"
  }
  graphql_public: {
    Tables: {
      [_ in never]: never
    }
    Views: {
      [_ in never]: never
    }
    Functions: {
      graphql: {
        Args: {
          extensions?: Json
          operationName?: string
          query?: string
          variables?: Json
        }
        Returns: Json
      }
    }
    Enums: {
      [_ in never]: never
    }
    CompositeTypes: {
      [_ in never]: never
    }
  }
  public: {
    Tables: {
      account_file_shares: {
        Row: {
          created_at: string
          filename: string
          id: string
          mac_id: string
          mime_type: string
          owner_user_id: string
          public_id: string
          r2_key: string
          size_bytes: number
          source: string
          taken_down_at: string | null
          updated_at: string
        }
        Insert: {
          created_at?: string
          filename: string
          id?: string
          mac_id: string
          mime_type: string
          owner_user_id: string
          public_id: string
          r2_key: string
          size_bytes: number
          source: string
          taken_down_at?: string | null
          updated_at?: string
        }
        Update: {
          created_at?: string
          filename?: string
          id?: string
          mac_id?: string
          mime_type?: string
          owner_user_id?: string
          public_id?: string
          r2_key?: string
          size_bytes?: number
          source?: string
          taken_down_at?: string | null
          updated_at?: string
        }
        Relationships: []
      }
      agent_events: {
        Row: {
          agent_id: string | null
          approval_id: string | null
          channel: string | null
          cursor: number
          detail: string | null
          external_message_id: string | null
          id: string
          kind: string
          langfuse_trace_id: string | null
          occurred_at: string
          raw_payload: Json | null
          run_id: string | null
          severity: string
          status: string | null
          tenant_id: string
          title: string | null
          tool_call_id: string | null
          trace_id: string | null
        }
        Insert: {
          agent_id?: string | null
          approval_id?: string | null
          channel?: string | null
          cursor?: number
          detail?: string | null
          external_message_id?: string | null
          id?: string
          kind: string
          langfuse_trace_id?: string | null
          occurred_at?: string
          raw_payload?: Json | null
          run_id?: string | null
          severity?: string
          status?: string | null
          tenant_id: string
          title?: string | null
          tool_call_id?: string | null
          trace_id?: string | null
        }
        Update: {
          agent_id?: string | null
          approval_id?: string | null
          channel?: string | null
          cursor?: number
          detail?: string | null
          external_message_id?: string | null
          id?: string
          kind?: string
          langfuse_trace_id?: string | null
          occurred_at?: string
          raw_payload?: Json | null
          run_id?: string | null
          severity?: string
          status?: string | null
          tenant_id?: string
          title?: string | null
          tool_call_id?: string | null
          trace_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "agent_events_agent_id_fkey"
            columns: ["agent_id"]
            isOneToOne: false
            referencedRelation: "agents"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "agent_events_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      agent_file_links: {
        Row: {
          agent_slug: string
          channel_platform: string | null
          created_at: string
          expires_at: string | null
          filename: string
          id: string
          link_id: string
          mime_type: string
          path: string
          public_request: string | null
          public_requested_by: string | null
          r2_key: string
          ready_at: string | null
          size_bytes: number
          status: string
          tenant_id: string
          title: string | null
          visibility: string
          visibility_changed_at: string | null
          visibility_changed_by: string | null
          visibility_changed_by_user_id: string | null
        }
        Insert: {
          agent_slug: string
          channel_platform?: string | null
          created_at?: string
          expires_at?: string | null
          filename: string
          id?: string
          link_id: string
          mime_type: string
          path: string
          public_request?: string | null
          public_requested_by?: string | null
          r2_key: string
          ready_at?: string | null
          size_bytes: number
          status?: string
          tenant_id: string
          title?: string | null
          visibility?: string
          visibility_changed_at?: string | null
          visibility_changed_by?: string | null
          visibility_changed_by_user_id?: string | null
        }
        Update: {
          agent_slug?: string
          channel_platform?: string | null
          created_at?: string
          expires_at?: string | null
          filename?: string
          id?: string
          link_id?: string
          mime_type?: string
          path?: string
          public_request?: string | null
          public_requested_by?: string | null
          r2_key?: string
          ready_at?: string | null
          size_bytes?: number
          status?: string
          tenant_id?: string
          title?: string | null
          visibility?: string
          visibility_changed_at?: string | null
          visibility_changed_by?: string | null
          visibility_changed_by_user_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "agent_file_links_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      agent_mcp_servers: {
        Row: {
          agent_id: string | null
          auth_type: string
          connected_by_user_id: string | null
          created_at: string
          description: string | null
          headers: Json
          id: string
          lane: string
          name: string
          oauth_data_enc: Json | null
          oauth_error: string | null
          oauth_state: string | null
          oauth_status: string | null
          owner_user_id: string | null
          runtime_mcp_client_id: string | null
          runtime_server_key: string | null
          secret_headers_enc: Json | null
          tenant_id: string
          tools_cache: Json | null
          transport: string
          updated_at: string
          url: string | null
        }
        Insert: {
          agent_id?: string | null
          auth_type?: string
          connected_by_user_id?: string | null
          created_at?: string
          description?: string | null
          headers?: Json
          id?: string
          lane?: string
          name: string
          oauth_data_enc?: Json | null
          oauth_error?: string | null
          oauth_state?: string | null
          oauth_status?: string | null
          owner_user_id?: string | null
          runtime_mcp_client_id?: string | null
          runtime_server_key?: string | null
          secret_headers_enc?: Json | null
          tenant_id: string
          tools_cache?: Json | null
          transport?: string
          updated_at?: string
          url?: string | null
        }
        Update: {
          agent_id?: string | null
          auth_type?: string
          connected_by_user_id?: string | null
          created_at?: string
          description?: string | null
          headers?: Json
          id?: string
          lane?: string
          name?: string
          oauth_data_enc?: Json | null
          oauth_error?: string | null
          oauth_state?: string | null
          oauth_status?: string | null
          owner_user_id?: string | null
          runtime_mcp_client_id?: string | null
          runtime_server_key?: string | null
          secret_headers_enc?: Json | null
          tenant_id?: string
          tools_cache?: Json | null
          transport?: string
          updated_at?: string
          url?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "agent_mcp_servers_agent_id_fkey"
            columns: ["agent_id"]
            isOneToOne: false
            referencedRelation: "agents"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "agent_mcp_servers_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      agent_members: {
        Row: {
          agent_id: string
          created_at: string
          role: string
          tenant_id: string
          user_id: string
        }
        Insert: {
          agent_id: string
          created_at?: string
          role?: string
          tenant_id: string
          user_id: string
        }
        Update: {
          agent_id?: string
          created_at?: string
          role?: string
          tenant_id?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "agent_members_agent_id_fkey"
            columns: ["agent_id"]
            isOneToOne: false
            referencedRelation: "agents"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "agent_members_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      agent_questions: {
        Row: {
          agent_id: string | null
          agent_slug: string
          answer: Json | null
          answered_at: string | null
          answered_by: string | null
          created_at: string
          id: string
          question: Json
          session_id: string
          status: string
          target_user_id: string
          tenant_id: string
        }
        Insert: {
          agent_id?: string | null
          agent_slug: string
          answer?: Json | null
          answered_at?: string | null
          answered_by?: string | null
          created_at?: string
          id: string
          question: Json
          session_id: string
          status?: string
          target_user_id: string
          tenant_id: string
        }
        Update: {
          agent_id?: string | null
          agent_slug?: string
          answer?: Json | null
          answered_at?: string | null
          answered_by?: string | null
          created_at?: string
          id?: string
          question?: Json
          session_id?: string
          status?: string
          target_user_id?: string
          tenant_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "agent_questions_agent_id_fkey"
            columns: ["agent_id"]
            isOneToOne: false
            referencedRelation: "agents"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "agent_questions_session_id_fkey"
            columns: ["session_id"]
            isOneToOne: false
            referencedRelation: "chat_sessions"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "agent_questions_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      agents: {
        Row: {
          chat_history_shared_at: string | null
          cloneable: boolean
          cloned_from_agent_id: string | null
          created_at: string
          description: string | null
          heartbeat_cron: string | null
          heartbeat_disabled_reason: string | null
          heartbeat_enabled: boolean
          heartbeat_failure_count: number
          heartbeat_timezone: string
          id: string
          instructions: string
          kind: string
          last_heartbeat_at: string | null
          mcp_client_ids: string[]
          model: string | null
          name: string
          next_heartbeat_at: string | null
          owner_user_id: string | null
          profile_html: string | null
          run_visibility: string
          serverless_mcp_server_ids: string[]
          skill_names: string[]
          skillsFormat: string
          slug: string
          source_agent_id: string | null
          status: string
          subagent_slugs: string[]
          template_baseline: Json
          template_id: string | null
          template_version: string | null
          tenant_id: string
          tool_names: string[]
        }
        Insert: {
          chat_history_shared_at?: string | null
          cloneable?: boolean
          cloned_from_agent_id?: string | null
          created_at?: string
          description?: string | null
          heartbeat_cron?: string | null
          heartbeat_disabled_reason?: string | null
          heartbeat_enabled?: boolean
          heartbeat_failure_count?: number
          heartbeat_timezone?: string
          id?: string
          instructions: string
          kind?: string
          last_heartbeat_at?: string | null
          mcp_client_ids?: string[]
          model?: string | null
          name: string
          next_heartbeat_at?: string | null
          owner_user_id?: string | null
          profile_html?: string | null
          run_visibility?: string
          serverless_mcp_server_ids?: string[]
          skill_names?: string[]
          skillsFormat?: string
          slug: string
          source_agent_id?: string | null
          status?: string
          subagent_slugs?: string[]
          template_baseline?: Json
          template_id?: string | null
          template_version?: string | null
          tenant_id: string
          tool_names?: string[]
        }
        Update: {
          chat_history_shared_at?: string | null
          cloneable?: boolean
          cloned_from_agent_id?: string | null
          created_at?: string
          description?: string | null
          heartbeat_cron?: string | null
          heartbeat_disabled_reason?: string | null
          heartbeat_enabled?: boolean
          heartbeat_failure_count?: number
          heartbeat_timezone?: string
          id?: string
          instructions?: string
          kind?: string
          last_heartbeat_at?: string | null
          mcp_client_ids?: string[]
          model?: string | null
          name?: string
          next_heartbeat_at?: string | null
          owner_user_id?: string | null
          profile_html?: string | null
          run_visibility?: string
          serverless_mcp_server_ids?: string[]
          skill_names?: string[]
          skillsFormat?: string
          slug?: string
          source_agent_id?: string | null
          status?: string
          subagent_slugs?: string[]
          template_baseline?: Json
          template_id?: string | null
          template_version?: string | null
          tenant_id?: string
          tool_names?: string[]
        }
        Relationships: [
          {
            foreignKeyName: "agents_cloned_from_agent_id_fkey"
            columns: ["cloned_from_agent_id"]
            isOneToOne: false
            referencedRelation: "agents"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "agents_source_agent_id_fkey"
            columns: ["source_agent_id"]
            isOneToOne: false
            referencedRelation: "agents"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "agents_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      background_agent_runs: {
        Row: {
          agent_id: string | null
          completed_at: string | null
          created_at: string
          created_by: string | null
          id: string
          idempotency_key: string | null
          last_error: string | null
          last_event_seq: number
          last_heartbeat_at: string | null
          metadata: Json
          owner_user_id: string | null
          runtime_run_id: string | null
          session_id: string | null
          started_at: string | null
          status: string
          task_ticket_id: string | null
          tenant_id: string
          trigger_kind: string
          updated_at: string
        }
        Insert: {
          agent_id?: string | null
          completed_at?: string | null
          created_at?: string
          created_by?: string | null
          id?: string
          idempotency_key?: string | null
          last_error?: string | null
          last_event_seq?: number
          last_heartbeat_at?: string | null
          metadata?: Json
          owner_user_id?: string | null
          runtime_run_id?: string | null
          session_id?: string | null
          started_at?: string | null
          status?: string
          task_ticket_id?: string | null
          tenant_id: string
          trigger_kind?: string
          updated_at?: string
        }
        Update: {
          agent_id?: string | null
          completed_at?: string | null
          created_at?: string
          created_by?: string | null
          id?: string
          idempotency_key?: string | null
          last_error?: string | null
          last_event_seq?: number
          last_heartbeat_at?: string | null
          metadata?: Json
          owner_user_id?: string | null
          runtime_run_id?: string | null
          session_id?: string | null
          started_at?: string | null
          status?: string
          task_ticket_id?: string | null
          tenant_id?: string
          trigger_kind?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "background_agent_runs_agent_id_fkey"
            columns: ["agent_id"]
            isOneToOne: false
            referencedRelation: "agents"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "background_agent_runs_session_id_fkey"
            columns: ["session_id"]
            isOneToOne: false
            referencedRelation: "chat_sessions"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "background_agent_runs_task_ticket_id_fkey"
            columns: ["task_ticket_id"]
            isOneToOne: false
            referencedRelation: "task_tickets"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "background_agent_runs_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      background_run_log_archives: {
        Row: {
          bytes: number
          created_at: string
          day: string
          files: number
          id: string
          r2_key: string
          raw_bytes: number
          tenant_id: string
        }
        Insert: {
          bytes: number
          created_at?: string
          day: string
          files: number
          id?: string
          r2_key: string
          raw_bytes: number
          tenant_id: string
        }
        Update: {
          bytes?: number
          created_at?: string
          day?: string
          files?: number
          id?: string
          r2_key?: string
          raw_bytes?: number
          tenant_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "background_run_log_archives_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      channel_connections: {
        Row: {
          agent_slug: string
          created_at: string
          external_app_id: string | null
          id: string
          metadata: Json
          platform: string
          status: string
          tenant_id: string
          updated_at: string
        }
        Insert: {
          agent_slug: string
          created_at?: string
          external_app_id?: string | null
          id?: string
          metadata?: Json
          platform: string
          status?: string
          tenant_id: string
          updated_at?: string
        }
        Update: {
          agent_slug?: string
          created_at?: string
          external_app_id?: string | null
          id?: string
          metadata?: Json
          platform?: string
          status?: string
          tenant_id?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "channel_connections_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      channel_pairing_codes: {
        Row: {
          agent_slug: string
          claimed_at: string | null
          claimed_external_user_id: string | null
          code: string
          created_at: string
          expires_at: string
          id: string
          platform: string
          tenant_id: string
          user_id: string
        }
        Insert: {
          agent_slug: string
          claimed_at?: string | null
          claimed_external_user_id?: string | null
          code: string
          created_at?: string
          expires_at: string
          id?: string
          platform: string
          tenant_id: string
          user_id: string
        }
        Update: {
          agent_slug?: string
          claimed_at?: string | null
          claimed_external_user_id?: string | null
          code?: string
          created_at?: string
          expires_at?: string
          id?: string
          platform?: string
          tenant_id?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "channel_pairing_codes_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      channel_user_links: {
        Row: {
          agent_slug: string
          created_at: string
          external_display_name: string | null
          external_user_id: string
          id: string
          platform: string
          tenant_id: string
          user_id: string
        }
        Insert: {
          agent_slug: string
          created_at?: string
          external_display_name?: string | null
          external_user_id: string
          id?: string
          platform: string
          tenant_id: string
          user_id: string
        }
        Update: {
          agent_slug?: string
          created_at?: string
          external_display_name?: string | null
          external_user_id?: string
          id?: string
          platform?: string
          tenant_id?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "channel_user_links_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      chat_session_read_state: {
        Row: {
          last_read_at: string
          session_id: string
          tenant_id: string
          user_id: string
        }
        Insert: {
          last_read_at?: string
          session_id: string
          tenant_id: string
          user_id: string
        }
        Update: {
          last_read_at?: string
          session_id?: string
          tenant_id?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "chat_session_read_state_session_id_fkey"
            columns: ["session_id"]
            isOneToOne: false
            referencedRelation: "chat_sessions"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "chat_session_read_state_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      chat_session_shares: {
        Row: {
          session_id: string
          shared_at: string
          shared_by: string | null
          user_id: string
        }
        Insert: {
          session_id: string
          shared_at?: string
          shared_by?: string | null
          user_id: string
        }
        Update: {
          session_id?: string
          shared_at?: string
          shared_by?: string | null
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "chat_session_shares_session_id_fkey"
            columns: ["session_id"]
            isOneToOne: false
            referencedRelation: "chat_sessions"
            referencedColumns: ["id"]
          },
        ]
      }
      chat_sessions: {
        Row: {
          agent_id: string
          attachment_ids: string[]
          channel_platform: string | null
          channel_resource_id: string | null
          created_at: string
          delegation: Json | null
          id: string
          last_message_at: string | null
          last_reply_at: string | null
          pinned_at: string | null
          tenant_id: string
          title: string | null
          user_id: string | null
        }
        Insert: {
          agent_id: string
          attachment_ids?: string[]
          channel_platform?: string | null
          channel_resource_id?: string | null
          created_at?: string
          delegation?: Json | null
          id?: string
          last_message_at?: string | null
          last_reply_at?: string | null
          pinned_at?: string | null
          tenant_id: string
          title?: string | null
          user_id?: string | null
        }
        Update: {
          agent_id?: string
          attachment_ids?: string[]
          channel_platform?: string | null
          channel_resource_id?: string | null
          created_at?: string
          delegation?: Json | null
          id?: string
          last_message_at?: string | null
          last_reply_at?: string | null
          pinned_at?: string | null
          tenant_id?: string
          title?: string | null
          user_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "chat_sessions_agent_id_fkey"
            columns: ["agent_id"]
            isOneToOne: false
            referencedRelation: "agents"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "chat_sessions_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      data_deletion_jobs: {
        Row: {
          attempts: number
          completed_at: string | null
          created_at: string
          due_at: string
          id: string
          last_error: string | null
          lease_until: string | null
          next_attempt_at: string
          reason: string
          requested_by: string | null
          scope: string
          status: string
          steps: Json
          target: Json
          tenant_id: string | null
          tenant_slug: string | null
          updated_at: string
          verification: Json | null
        }
        Insert: {
          attempts?: number
          completed_at?: string | null
          created_at?: string
          due_at: string
          id?: string
          last_error?: string | null
          lease_until?: string | null
          next_attempt_at?: string
          reason: string
          requested_by?: string | null
          scope: string
          status?: string
          steps?: Json
          target?: Json
          tenant_id?: string | null
          tenant_slug?: string | null
          updated_at?: string
          verification?: Json | null
        }
        Update: {
          attempts?: number
          completed_at?: string | null
          created_at?: string
          due_at?: string
          id?: string
          last_error?: string | null
          lease_until?: string | null
          next_attempt_at?: string
          reason?: string
          requested_by?: string | null
          scope?: string
          status?: string
          steps?: Json
          target?: Json
          tenant_id?: string | null
          tenant_slug?: string | null
          updated_at?: string
          verification?: Json | null
        }
        Relationships: [
          {
            foreignKeyName: "data_deletion_jobs_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      drive_folder_shares: {
        Row: {
          object_id: string
          shared_at: string
          shared_by: string | null
          user_id: string
        }
        Insert: {
          object_id: string
          shared_at?: string
          shared_by?: string | null
          user_id: string
        }
        Update: {
          object_id?: string
          shared_at?: string
          shared_by?: string | null
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "drive_folder_shares_object_id_fkey"
            columns: ["object_id"]
            isOneToOne: false
            referencedRelation: "drive_objects"
            referencedColumns: ["id"]
          },
        ]
      }
      drive_objects: {
        Row: {
          onboarding_id: string | null
          onboarding_agent_slugs: string[]
          created_at: string
          etag: string | null
          filename: string
          id: string
          kind: string
          mime_type: string | null
          origin: string
          owner_agent_id: string | null
          owner_user_id: string | null
          parent_id: string | null
          r2_bucket: string | null
          r2_key: string | null
          ready_at: string | null
          size_bytes: number | null
          status: string
          tenant_id: string
          trashed_at: string | null
          updated_at: string
          visibility: string
        }
        Insert: {
          onboarding_id?: string | null
          onboarding_agent_slugs?: string[]
          created_at?: string
          etag?: string | null
          filename: string
          id?: string
          kind?: string
          mime_type?: string | null
          origin: string
          owner_agent_id?: string | null
          owner_user_id?: string | null
          parent_id?: string | null
          r2_bucket?: string | null
          r2_key?: string | null
          ready_at?: string | null
          size_bytes?: number | null
          status?: string
          tenant_id: string
          trashed_at?: string | null
          updated_at?: string
          visibility?: string
        }
        Update: {
          onboarding_id?: string | null
          onboarding_agent_slugs?: string[]
          created_at?: string
          etag?: string | null
          filename?: string
          id?: string
          kind?: string
          mime_type?: string | null
          origin?: string
          owner_agent_id?: string | null
          owner_user_id?: string | null
          parent_id?: string | null
          r2_bucket?: string | null
          r2_key?: string | null
          ready_at?: string | null
          size_bytes?: number | null
          status?: string
          tenant_id?: string
          trashed_at?: string | null
          updated_at?: string
          visibility?: string
        }
        Relationships: [
          {
            foreignKeyName: "drive_objects_owner_agent_id_fkey"
            columns: ["owner_agent_id"]
            isOneToOne: false
            referencedRelation: "agents"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "drive_objects_parent_id_fkey"
            columns: ["parent_id"]
            isOneToOne: false
            referencedRelation: "drive_objects"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "drive_objects_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      embed_chain_members: {
        Row: {
          chain_id: string
          created_at: string
          email: string
          tenant_id: string
          updated_at: string
          user_id: string
        }
        Insert: {
          chain_id: string
          created_at?: string
          email: string
          tenant_id: string
          updated_at?: string
          user_id: string
        }
        Update: {
          chain_id?: string
          created_at?: string
          email?: string
          tenant_id?: string
          updated_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "embed_chain_members_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      embed_tickets: {
        Row: {
          consumed_at: string | null
          created_at: string
          expires_at: string
          id: string
          source: string
          tenant_id: string
          user_id: string
        }
        Insert: {
          consumed_at?: string | null
          created_at?: string
          expires_at: string
          id: string
          source: string
          tenant_id: string
          user_id: string
        }
        Update: {
          consumed_at?: string | null
          created_at?: string
          expires_at?: string
          id?: string
          source?: string
          tenant_id?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "embed_tickets_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      embed_workspace_configs: {
        Row: {
          allowed_origins: string[]
          created_at: string
          enabled: boolean
          secret_envelope: Json | null
          secret_generated_at: string | null
          specialist_slugs: string[] | null
          tenant_id: string
          updated_at: string
        }
        Insert: {
          allowed_origins?: string[]
          created_at?: string
          enabled?: boolean
          secret_envelope?: Json | null
          secret_generated_at?: string | null
          specialist_slugs?: string[] | null
          tenant_id: string
          updated_at?: string
        }
        Update: {
          allowed_origins?: string[]
          created_at?: string
          enabled?: boolean
          secret_envelope?: Json | null
          secret_generated_at?: string | null
          specialist_slugs?: string[] | null
          tenant_id?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "embed_workspace_configs_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: true
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      feed_channel_members: {
        Row: {
          agent_slug: string | null
          channel_id: string
          created_at: string
          id: string
          member_key: string | null
          member_kind: string
          role: string
          tenant_id: string
          user_id: string | null
        }
        Insert: {
          agent_slug?: string | null
          channel_id: string
          created_at?: string
          id?: string
          member_kind: string
          role: string
          tenant_id: string
          user_id?: string | null
        }
        Update: {
          agent_slug?: string | null
          channel_id?: string
          created_at?: string
          id?: string
          member_kind?: string
          role?: string
          tenant_id?: string
          user_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "feed_channel_members_channel_id_fkey"
            columns: ["channel_id"]
            isOneToOne: false
            referencedRelation: "feed_channels"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "feed_channel_members_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      feed_channels: {
        Row: {
          agent_engine: string
          onboarding_owner_user_id: string | null
          archived_at: string | null
          created_at: string
          created_by: string | null
          id: string
          is_default: boolean
          last_message_at: string | null
          name: string
          purpose: string | null
          slug: string
          tenant_id: string
          updated_at: string
          visibility: string
        }
        Insert: {
          agent_engine?: string
          onboarding_owner_user_id?: string | null
          archived_at?: string | null
          created_at?: string
          created_by?: string | null
          id?: string
          is_default?: boolean
          last_message_at?: string | null
          name: string
          purpose?: string | null
          slug: string
          tenant_id: string
          updated_at?: string
          visibility?: string
        }
        Update: {
          agent_engine?: string
          onboarding_owner_user_id?: string | null
          archived_at?: string | null
          created_at?: string
          created_by?: string | null
          id?: string
          is_default?: boolean
          last_message_at?: string | null
          name?: string
          purpose?: string | null
          slug?: string
          tenant_id?: string
          updated_at?: string
          visibility?: string
        }
        Relationships: [
          {
            foreignKeyName: "feed_channels_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      feed_messages: {
        Row: {
          onboarding_key: string | null
          resource_refs: Json
          agent_id: string | null
          author_id: string | null
          body: string
          card: Json | null
          channel_id: string
          created_at: string
          id: string
          parent_id: string | null
          reactions: Json
          seq: number | null
          status: string
          tenant_id: string
          turn_id: string | null
          updated_at: string
        }
        Insert: {
          onboarding_key?: string | null
          resource_refs?: Json
          agent_id?: string | null
          author_id?: string | null
          body: string
          card?: Json | null
          channel_id: string
          created_at?: string
          id?: string
          parent_id?: string | null
          reactions?: Json
          seq?: number | null
          status?: string
          tenant_id: string
          turn_id?: string | null
          updated_at?: string
        }
        Update: {
          onboarding_key?: string | null
          resource_refs?: Json
          agent_id?: string | null
          author_id?: string | null
          body?: string
          card?: Json | null
          channel_id?: string
          created_at?: string
          id?: string
          parent_id?: string | null
          reactions?: Json
          seq?: number | null
          status?: string
          tenant_id?: string
          turn_id?: string | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "feed_messages_agent_id_fkey"
            columns: ["agent_id"]
            isOneToOne: false
            referencedRelation: "agents"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "feed_messages_channel_id_fkey"
            columns: ["channel_id"]
            isOneToOne: false
            referencedRelation: "feed_channels"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "feed_messages_parent_id_fkey"
            columns: ["parent_id"]
            isOneToOne: false
            referencedRelation: "feed_messages"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "feed_messages_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      feed_thread_read_state: {
        Row: {
          channel_id: string
          last_read_at: string
          parent_id: string
          tenant_id: string
          user_id: string
        }
        Insert: {
          channel_id: string
          last_read_at: string
          parent_id: string
          tenant_id: string
          user_id: string
        }
        Update: {
          channel_id?: string
          last_read_at?: string
          parent_id?: string
          tenant_id?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "feed_thread_read_state_channel_id_fkey"
            columns: ["channel_id"]
            isOneToOne: false
            referencedRelation: "feed_channels"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "feed_thread_read_state_parent_id_fkey"
            columns: ["parent_id"]
            isOneToOne: false
            referencedRelation: "feed_messages"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "feed_thread_read_state_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      feed_notification_preferences: {
        Row: {
          channel_id: string
          mode: string
          tenant_id: string
          user_id: string
        }
        Insert: {
          channel_id: string
          mode?: string
          tenant_id: string
          user_id: string
        }
        Update: {
          channel_id?: string
          mode?: string
          tenant_id?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "feed_notification_preferences_channel_id_fkey"
            columns: ["channel_id"]
            isOneToOne: false
            referencedRelation: "feed_channels"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "feed_notification_preferences_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      feed_events: {
        Row: { channel_id: string; seq: number; tenant_id: string; type: string; message_id: string | null; turn_id: string | null; payload: Json; created_at: string }
        Insert: { channel_id: string; seq: number; tenant_id: string; type: string; message_id?: string | null; turn_id?: string | null; payload?: Json; created_at?: string }
        Update: { channel_id?: string; seq?: number; tenant_id?: string; type?: string; message_id?: string | null; turn_id?: string | null; payload?: Json; created_at?: string }
        Relationships: [
          { foreignKeyName: "feed_events_channel_id_fkey"; columns: ["channel_id"]; isOneToOne: false; referencedRelation: "feed_channels"; referencedColumns: ["id"] },
          { foreignKeyName: "feed_events_tenant_id_fkey"; columns: ["tenant_id"]; isOneToOne: false; referencedRelation: "tenants"; referencedColumns: ["id"] },
        ]
      }
      feed_channel_seqs: {
        Row: { channel_id: string; last_seq: number }
        Insert: { channel_id: string; last_seq: number }
        Update: { channel_id?: string; last_seq?: number }
        Relationships: [{ foreignKeyName: "feed_channel_seqs_channel_id_fkey"; columns: ["channel_id"]; isOneToOne: true; referencedRelation: "feed_channels"; referencedColumns: ["id"] }]
      }
      agent_turns: {
        Row: {
          id: string; tenant_id: string; surface: string; channel_id: string | null; agent_id: string; agent_slug: string
          trigger_message_id: string; after_turn_id: string | null; status: string; attempts: number; redeliveries: number
          claimed_until: string | null; next_attempt_at: string | null; lease_until: string | null; reply_message_id: string | null
          last_error: string | null; requested_by: string | null; locale: string | null; delivered_at: string | null
          first_frame_at: string | null; completed_at: string | null; created_at: string; updated_at: string
          project_id: string | null; anchor_kind: string | null; anchor_ref: string | null; ticket_id: string | null
          mention_depth: number; conversation_key: string; client_conversation_id: string | null
        }
        Insert: {
          id?: string; tenant_id: string; surface?: string; channel_id?: string | null; agent_id: string; agent_slug: string
          trigger_message_id: string; after_turn_id?: string | null; status?: string; attempts?: number; redeliveries?: number
          claimed_until?: string | null; next_attempt_at?: string | null; lease_until?: string | null; reply_message_id?: string | null
          last_error?: string | null; requested_by?: string | null; locale?: string | null; delivered_at?: string | null
          first_frame_at?: string | null; completed_at?: string | null; created_at?: string; updated_at?: string
          project_id?: string | null; anchor_kind?: string | null; anchor_ref?: string | null; ticket_id?: string | null
          mention_depth?: number; client_conversation_id?: string | null
        }
        Update: {
          id?: string; tenant_id?: string; surface?: string; channel_id?: string | null; agent_id?: string; agent_slug?: string
          trigger_message_id?: string; after_turn_id?: string | null; status?: string; attempts?: number; redeliveries?: number
          claimed_until?: string | null; next_attempt_at?: string | null; lease_until?: string | null; reply_message_id?: string | null
          last_error?: string | null; requested_by?: string | null; locale?: string | null; delivered_at?: string | null
          first_frame_at?: string | null; completed_at?: string | null; created_at?: string; updated_at?: string
          project_id?: string | null; anchor_kind?: string | null; anchor_ref?: string | null; ticket_id?: string | null
          mention_depth?: number; client_conversation_id?: string | null
        }
        Relationships: [
          { foreignKeyName: "agent_turns_client_conversation_id_fkey"; columns: ["client_conversation_id"]; isOneToOne: false; referencedRelation: "client_conversations"; referencedColumns: ["id"] },
          { foreignKeyName: "agent_turns_project_id_fkey"; columns: ["project_id"]; isOneToOne: false; referencedRelation: "task_projects"; referencedColumns: ["id"] },
          { foreignKeyName: "agent_turns_ticket_id_fkey"; columns: ["ticket_id"]; isOneToOne: false; referencedRelation: "task_tickets"; referencedColumns: ["id"] },
          { foreignKeyName: "agent_turns_tenant_id_fkey"; columns: ["tenant_id"]; isOneToOne: false; referencedRelation: "tenants"; referencedColumns: ["id"] },
          { foreignKeyName: "agent_turns_channel_id_fkey"; columns: ["channel_id"]; isOneToOne: false; referencedRelation: "feed_channels"; referencedColumns: ["id"] },
          { foreignKeyName: "agent_turns_agent_id_fkey"; columns: ["agent_id"]; isOneToOne: false; referencedRelation: "agents"; referencedColumns: ["id"] },
          { foreignKeyName: "agent_turns_after_turn_id_fkey"; columns: ["after_turn_id"]; isOneToOne: false; referencedRelation: "agent_turns"; referencedColumns: ["id"] },
        ]
      }
      api_clients: {
        Row: {
          id: string; name: string; status: string; webhook_url: string | null; webhook_secret: Json | null
          computer_limit: number; created_at: string; updated_at: string
        }
        Insert: {
          id?: string; name: string; status?: string; webhook_url?: string | null; webhook_secret?: Json | null
          computer_limit?: number; created_at?: string; updated_at?: string
        }
        Update: {
          id?: string; name?: string; status?: string; webhook_url?: string | null; webhook_secret?: Json | null
          computer_limit?: number; created_at?: string; updated_at?: string
        }
        Relationships: []
      }
      api_client_keys: {
        Row: {
          id: string; client_id: string; mode: string; key_hash: string; key_prefix: string; label: string | null
          created_at: string; last_used_at: string | null; revoked_at: string | null
        }
        Insert: {
          id?: string; client_id: string; mode: string; key_hash: string; key_prefix: string; label?: string | null
          created_at?: string; last_used_at?: string | null; revoked_at?: string | null
        }
        Update: {
          id?: string; client_id?: string; mode?: string; key_hash?: string; key_prefix?: string; label?: string | null
          created_at?: string; last_used_at?: string | null; revoked_at?: string | null
        }
        Relationships: [
          { foreignKeyName: "api_client_keys_client_id_fkey"; columns: ["client_id"]; isOneToOne: false; referencedRelation: "api_clients"; referencedColumns: ["id"] },
        ]
      }
      api_client_computers: {
        Row: {
          id: string; client_id: string; mode: string; tenant_id: string | null; external_id: string; locale: string; created_at: string
          status: string; last_error: string | null; name: string | null; owner_email: string | null
          owner_user_id: string | null; created_by_api: boolean; status_changed_at: string
        }
        Insert: {
          id?: string; client_id: string; mode: string; tenant_id?: string | null; external_id: string; locale?: string; created_at?: string
          status?: string; last_error?: string | null; name?: string | null; owner_email?: string | null
          owner_user_id?: string | null; created_by_api?: boolean; status_changed_at?: string
        }
        Update: {
          id?: string; client_id?: string; mode?: string; tenant_id?: string | null; external_id?: string; locale?: string; created_at?: string
          status?: string; last_error?: string | null; name?: string | null; owner_email?: string | null
          owner_user_id?: string | null; created_by_api?: boolean; status_changed_at?: string
        }
        Relationships: [
          { foreignKeyName: "api_client_computers_client_id_fkey"; columns: ["client_id"]; isOneToOne: false; referencedRelation: "api_clients"; referencedColumns: ["id"] },
          { foreignKeyName: "api_client_computers_tenant_id_fkey"; columns: ["tenant_id"]; isOneToOne: true; referencedRelation: "tenants"; referencedColumns: ["id"] },
        ]
      }
      client_conversations: {
        Row: {
          id: string; tenant_id: string; client_computer_id: string; external_id: string; kind: string; title: string | null
          last_seq: number; created_at: string; updated_at: string
        }
        Insert: {
          id?: string; tenant_id: string; client_computer_id: string; external_id: string; kind?: string; title?: string | null
          last_seq?: number; created_at?: string; updated_at?: string
        }
        Update: {
          id?: string; tenant_id?: string; client_computer_id?: string; external_id?: string; kind?: string; title?: string | null
          last_seq?: number; created_at?: string; updated_at?: string
        }
        Relationships: [
          { foreignKeyName: "client_conversations_client_computer_id_fkey"; columns: ["client_computer_id"]; isOneToOne: false; referencedRelation: "api_client_computers"; referencedColumns: ["id"] },
          { foreignKeyName: "client_conversations_tenant_id_fkey"; columns: ["tenant_id"]; isOneToOne: false; referencedRelation: "tenants"; referencedColumns: ["id"] },
        ]
      }
      client_turn_usage: {
        Row: {
          turn_id: string; provider: string; model: string; client_id: string; mode: string; client_computer_id: string
          conversation_id: string | null; conversation_external_id: string; agent_slug: string; author_external_id: string | null
          model_calls: number; input_tokens: number; cached_input_tokens: number; cache_write_tokens: number
          output_tokens: number; reasoning_tokens: number; cost_usd: number | null; calls: Json; completed_at: string; created_at: string
        }
        Insert: {
          turn_id: string; provider: string; model: string; client_id: string; mode: string; client_computer_id: string
          conversation_id?: string | null; conversation_external_id: string; agent_slug: string; author_external_id?: string | null
          model_calls?: number; input_tokens?: number; cached_input_tokens?: number; cache_write_tokens?: number
          output_tokens?: number; reasoning_tokens?: number; cost_usd?: number | null; calls?: Json; completed_at?: string; created_at?: string
        }
        Update: {
          turn_id?: string; provider?: string; model?: string; client_id?: string; mode?: string; client_computer_id?: string
          conversation_id?: string | null; conversation_external_id?: string; agent_slug?: string; author_external_id?: string | null
          model_calls?: number; input_tokens?: number; cached_input_tokens?: number; cache_write_tokens?: number
          output_tokens?: number; reasoning_tokens?: number; cost_usd?: number | null; calls?: Json; completed_at?: string; created_at?: string
        }
        Relationships: [
          { foreignKeyName: "client_turn_usage_client_id_fkey"; columns: ["client_id"]; isOneToOne: false; referencedRelation: "api_clients"; referencedColumns: ["id"] },
        ]
      }
      client_messages: {
        Row: {
          id: string; tenant_id: string; conversation_id: string; external_id: string | null; author_external_id: string | null
          author_name: string | null; agent_id: string | null; body: string; recent: Json | null; attachments: Json | null
          sent_at: string | null; status: string; card: Json | null; turn_id: string | null; created_at: string; updated_at: string
          model: string | null
        }
        Insert: {
          id?: string; tenant_id: string; conversation_id: string; external_id?: string | null; author_external_id?: string | null
          author_name?: string | null; agent_id?: string | null; body?: string; recent?: Json | null; attachments?: Json | null
          sent_at?: string | null; status?: string; card?: Json | null; turn_id?: string | null; created_at?: string; updated_at?: string
          model?: string | null
        }
        Update: {
          id?: string; tenant_id?: string; conversation_id?: string; external_id?: string | null; author_external_id?: string | null
          author_name?: string | null; agent_id?: string | null; body?: string; recent?: Json | null; attachments?: Json | null
          sent_at?: string | null; status?: string; card?: Json | null; turn_id?: string | null; created_at?: string; updated_at?: string
          model?: string | null
        }
        Relationships: [
          { foreignKeyName: "client_messages_conversation_id_fkey"; columns: ["conversation_id"]; isOneToOne: false; referencedRelation: "client_conversations"; referencedColumns: ["id"] },
          { foreignKeyName: "client_messages_agent_id_fkey"; columns: ["agent_id"]; isOneToOne: false; referencedRelation: "agents"; referencedColumns: ["id"] },
          { foreignKeyName: "client_messages_tenant_id_fkey"; columns: ["tenant_id"]; isOneToOne: false; referencedRelation: "tenants"; referencedColumns: ["id"] },
        ]
      }
      client_card_links: {
        Row: {
          id: string; client_id: string; client_computer_id: string; tenant_id: string; conversation_id: string; message_id: string
          request_index: number; kind: string; target: string; agent_id: string; token_hash: string; opened_by: string | null
          opened_by_name: string | null; created_at: string; expires_at: string; started_at: string | null; settled_at: string | null
          winner: boolean; told_agent_at: string | null
        }
        Insert: {
          id?: string; client_id: string; client_computer_id: string; tenant_id: string; conversation_id: string; message_id: string
          request_index: number; kind: string; target: string; agent_id: string; token_hash: string; opened_by?: string | null
          opened_by_name?: string | null; created_at?: string; expires_at: string; started_at?: string | null; settled_at?: string | null
          winner?: boolean; told_agent_at?: string | null
        }
        Update: {
          id?: string; client_id?: string; client_computer_id?: string; tenant_id?: string; conversation_id?: string; message_id?: string
          request_index?: number; kind?: string; target?: string; agent_id?: string; token_hash?: string; opened_by?: string | null
          opened_by_name?: string | null; created_at?: string; expires_at?: string; started_at?: string | null; settled_at?: string | null
          winner?: boolean; told_agent_at?: string | null
        }
        Relationships: [
          { foreignKeyName: "client_card_links_client_id_fkey"; columns: ["client_id"]; isOneToOne: false; referencedRelation: "api_clients"; referencedColumns: ["id"] },
          { foreignKeyName: "client_card_links_client_computer_id_fkey"; columns: ["client_computer_id"]; isOneToOne: false; referencedRelation: "api_client_computers"; referencedColumns: ["id"] },
          { foreignKeyName: "client_card_links_conversation_id_fkey"; columns: ["conversation_id"]; isOneToOne: false; referencedRelation: "client_conversations"; referencedColumns: ["id"] },
          { foreignKeyName: "client_card_links_message_id_fkey"; columns: ["message_id"]; isOneToOne: false; referencedRelation: "client_messages"; referencedColumns: ["id"] },
          { foreignKeyName: "client_card_links_agent_id_fkey"; columns: ["agent_id"]; isOneToOne: false; referencedRelation: "agents"; referencedColumns: ["id"] },
          { foreignKeyName: "client_card_links_tenant_id_fkey"; columns: ["tenant_id"]; isOneToOne: false; referencedRelation: "tenants"; referencedColumns: ["id"] },
        ]
      }
      client_events: {
        Row: {
          id: string; client_id: string; client_computer_id: string; tenant_id: string | null; conversation_id: string | null; seq: number | null
          type: string; turn_id: string | null; message_id: string | null; payload: Json; created_at: string; attempts: number
          next_attempt_at: string; claimed_until: string | null; delivered_at: string | null; gave_up_at: string | null
          last_error: string | null
        }
        Insert: {
          id?: string; client_id: string; client_computer_id: string; tenant_id?: string | null; conversation_id?: string | null; seq?: number | null
          type: string; turn_id?: string | null; message_id?: string | null; payload?: Json; created_at?: string; attempts?: number
          next_attempt_at?: string; claimed_until?: string | null; delivered_at?: string | null; gave_up_at?: string | null
          last_error?: string | null
        }
        Update: {
          id?: string; client_id?: string; client_computer_id?: string; tenant_id?: string | null; conversation_id?: string | null; seq?: number | null
          type?: string; turn_id?: string | null; message_id?: string | null; payload?: Json; created_at?: string; attempts?: number
          next_attempt_at?: string; claimed_until?: string | null; delivered_at?: string | null; gave_up_at?: string | null
          last_error?: string | null
        }
        Relationships: [
          { foreignKeyName: "client_events_client_id_fkey"; columns: ["client_id"]; isOneToOne: false; referencedRelation: "api_clients"; referencedColumns: ["id"] },
          { foreignKeyName: "client_events_client_computer_id_fkey"; columns: ["client_computer_id"]; isOneToOne: false; referencedRelation: "api_client_computers"; referencedColumns: ["id"] },
          { foreignKeyName: "client_events_conversation_id_fkey"; columns: ["conversation_id"]; isOneToOne: false; referencedRelation: "client_conversations"; referencedColumns: ["id"] },
          { foreignKeyName: "client_events_tenant_id_fkey"; columns: ["tenant_id"]; isOneToOne: false; referencedRelation: "tenants"; referencedColumns: ["id"] },
        ]
      }
      discussion_events: {
        Row: {
          stream: string; seq: number; tenant_id: string; project_id: string | null; ticket_id: string | null
          type: string; message_id: string | null; turn_id: string | null; payload: Json; created_at: string
        }
        Insert: {
          stream: string; seq: number; tenant_id: string; project_id?: string | null; ticket_id?: string | null
          type: string; message_id?: string | null; turn_id?: string | null; payload?: Json; created_at?: string
        }
        Update: {
          stream?: string; seq?: number; tenant_id?: string; project_id?: string | null; ticket_id?: string | null
          type?: string; message_id?: string | null; turn_id?: string | null; payload?: Json; created_at?: string
        }
        Relationships: [
          { foreignKeyName: "discussion_events_tenant_id_fkey"; columns: ["tenant_id"]; isOneToOne: false; referencedRelation: "tenants"; referencedColumns: ["id"] },
          { foreignKeyName: "discussion_events_project_id_fkey"; columns: ["project_id"]; isOneToOne: false; referencedRelation: "task_projects"; referencedColumns: ["id"] },
          { foreignKeyName: "discussion_events_ticket_id_fkey"; columns: ["ticket_id"]; isOneToOne: false; referencedRelation: "task_tickets"; referencedColumns: ["id"] },
        ]
      }
      discussion_event_seqs: {
        Row: { stream: string; tenant_id: string; project_id: string | null; ticket_id: string | null; last_seq: number }
        Insert: { stream: string; tenant_id: string; project_id?: string | null; ticket_id?: string | null; last_seq: number }
        Update: { stream?: string; tenant_id?: string; project_id?: string | null; ticket_id?: string | null; last_seq?: number }
        Relationships: []
      }
      agent_turn_inputs: {
        Row: { turn_id: string; message_id: string; position: number; delivered_at: string | null; created_at: string }
        Insert: { turn_id: string; message_id: string; position: number; delivered_at?: string | null; created_at?: string }
        Update: { turn_id?: string; message_id?: string; position?: number; delivered_at?: string | null; created_at?: string }
        Relationships: [{ foreignKeyName: "agent_turn_inputs_turn_id_fkey"; columns: ["turn_id"]; isOneToOne: false; referencedRelation: "agent_turns"; referencedColumns: ["id"] }]
      }
      feed_activity: {
        Row: {
          revision: number
          tenant_id: string
          user_id: string
        }
        Insert: {
          revision?: number
          tenant_id: string
          user_id: string
        }
        Update: {
          revision?: number
          tenant_id?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "feed_activity_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      feed_read_state: {
        Row: {
          channel_id: string
          last_read_at: string
          replies_read_before: string | null
          tenant_id: string
          user_id: string
        }
        Insert: {
          channel_id: string
          last_read_at?: string
          replies_read_before?: string | null
          tenant_id: string
          user_id: string
        }
        Update: {
          channel_id?: string
          last_read_at?: string
          replies_read_before?: string | null
          tenant_id?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "feed_read_state_channel_id_fkey"
            columns: ["channel_id"]
            isOneToOne: false
            referencedRelation: "feed_channels"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "feed_read_state_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      file_share_reports: {
        Row: {
          created_at: string
          id: string
          public_id: string
          reason: string
          resolved_at: string | null
        }
        Insert: {
          created_at?: string
          id?: string
          public_id: string
          reason: string
          resolved_at?: string | null
        }
        Update: {
          created_at?: string
          id?: string
          public_id?: string
          reason?: string
          resolved_at?: string | null
        }
        Relationships: []
      }
      global_catalog_items: {
        Row: {
          created_at: string
          description: string
          disabled: boolean
          id: string
          kind: string
          manifest: Json
          package_url: string | null
          r2_bucket: string | null
          r2_key: string | null
          runtime_min_version: string | null
          sha256: string | null
          slug: string
          title: string
          trust_tier: string
          updated_at: string
          version: string
        }
        Insert: {
          created_at?: string
          description?: string
          disabled?: boolean
          id?: string
          kind: string
          manifest?: Json
          package_url?: string | null
          r2_bucket?: string | null
          r2_key?: string | null
          runtime_min_version?: string | null
          sha256?: string | null
          slug: string
          title: string
          trust_tier?: string
          updated_at?: string
          version: string
        }
        Update: {
          created_at?: string
          description?: string
          disabled?: boolean
          id?: string
          kind?: string
          manifest?: Json
          package_url?: string | null
          r2_bucket?: string | null
          r2_key?: string | null
          runtime_min_version?: string | null
          sha256?: string | null
          slug?: string
          title?: string
          trust_tier?: string
          updated_at?: string
          version?: string
        }
        Relationships: []
      }
      inbox_notifications: {
        Row: {
          created_at: string
          dismissed_at: string | null
          id: string
          kind: string
          payload: Json
          read_at: string | null
          subject_deleted_at: string | null
          tenant_id: string
          user_id: string
        }
        Insert: {
          created_at?: string
          dismissed_at?: string | null
          id?: string
          kind: string
          payload?: Json
          read_at?: string | null
          subject_deleted_at?: string | null
          tenant_id: string
          user_id: string
        }
        Update: {
          created_at?: string
          dismissed_at?: string | null
          id?: string
          kind?: string
          payload?: Json
          read_at?: string | null
          subject_deleted_at?: string | null
          tenant_id?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "inbox_notifications_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      line_followers: {
        Row: {
          agent_slug: string
          display_name: string | null
          followed_at: string
          id: string
          last_seen_at: string | null
          line_user_id: string
          status: string
          tenant_id: string
          updated_at: string
        }
        Insert: {
          agent_slug: string
          display_name?: string | null
          followed_at?: string
          id?: string
          last_seen_at?: string | null
          line_user_id: string
          status?: string
          tenant_id: string
          updated_at?: string
        }
        Update: {
          agent_slug?: string
          display_name?: string | null
          followed_at?: string
          id?: string
          last_seen_at?: string | null
          line_user_id?: string
          status?: string
          tenant_id?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "line_followers_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      line_pairing_codes: {
        Row: {
          agent_slug: string
          claimed_at: string | null
          claimed_line_user_id: string | null
          code: string
          created_at: string
          expires_at: string
          id: string
          tenant_id: string
          user_id: string
        }
        Insert: {
          agent_slug: string
          claimed_at?: string | null
          claimed_line_user_id?: string | null
          code: string
          created_at?: string
          expires_at: string
          id?: string
          tenant_id: string
          user_id: string
        }
        Update: {
          agent_slug?: string
          claimed_at?: string | null
          claimed_line_user_id?: string | null
          code?: string
          created_at?: string
          expires_at?: string
          id?: string
          tenant_id?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "line_pairing_codes_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      line_user_links: {
        Row: {
          agent_slug: string
          created_at: string
          id: string
          line_display_name: string | null
          line_user_id: string
          tenant_id: string
          user_id: string
        }
        Insert: {
          agent_slug: string
          created_at?: string
          id?: string
          line_display_name?: string | null
          line_user_id: string
          tenant_id: string
          user_id: string
        }
        Update: {
          agent_slug?: string
          created_at?: string
          id?: string
          line_display_name?: string | null
          line_user_id?: string
          tenant_id?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "line_user_links_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      mac_cloud_link: {
        Row: {
          email: string | null
          id: boolean
          linked_at: string | null
          mac_id: string
          pending: Json | null
          pending_expires_at: string | null
          token: Json | null
          updated_at: string
        }
        Insert: {
          email?: string | null
          id?: boolean
          linked_at?: string | null
          mac_id: string
          pending?: Json | null
          pending_expires_at?: string | null
          token?: Json | null
          updated_at?: string
        }
        Update: {
          email?: string | null
          id?: boolean
          linked_at?: string | null
          mac_id?: string
          pending?: Json | null
          pending_expires_at?: string | null
          token?: Json | null
          updated_at?: string
        }
        Relationships: []
      }
      mac_link_requests: {
        Row: {
          approved_at: string | null
          approved_profile: Json | null
          approved_user_id: string | null
          codes_sent: number
          created_at: string
          device_code_hash: string
          expires_at: string
          id: string
          mac_id: string
          mac_name: string
          requester: string | null
          user_code: string
        }
        Insert: {
          approved_at?: string | null
          approved_profile?: Json | null
          approved_user_id?: string | null
          codes_sent?: number
          created_at?: string
          device_code_hash: string
          expires_at: string
          id?: string
          mac_id: string
          mac_name: string
          requester?: string | null
          user_code: string
        }
        Update: {
          approved_at?: string | null
          approved_profile?: Json | null
          approved_user_id?: string | null
          codes_sent?: number
          created_at?: string
          device_code_hash?: string
          expires_at?: string
          id?: string
          mac_id?: string
          mac_name?: string
          requester?: string | null
          user_code?: string
        }
        Relationships: []
      }
      mac_links: {
        Row: {
          created_at: string
          id: string
          last_used_at: string | null
          mac_id: string
          mac_name: string
          token_hash: string
          user_id: string
        }
        Insert: {
          created_at?: string
          id?: string
          last_used_at?: string | null
          mac_id: string
          mac_name: string
          token_hash: string
          user_id: string
        }
        Update: {
          created_at?: string
          id?: string
          last_used_at?: string | null
          mac_id?: string
          mac_name?: string
          token_hash?: string
          user_id?: string
        }
        Relationships: []
      }
      mac_remote_tunnels: {
        Row: {
          created_at: string
          dns_record_id: string | null
          id: string
          label: string
          mac_id: string
          mac_name: string
          tunnel_id: string
          updated_at: string
          user_id: string
        }
        Insert: {
          created_at?: string
          dns_record_id?: string | null
          id?: string
          label: string
          mac_id: string
          mac_name: string
          tunnel_id: string
          updated_at?: string
          user_id: string
        }
        Update: {
          created_at?: string
          dns_record_id?: string | null
          id?: string
          label?: string
          mac_id?: string
          mac_name?: string
          tunnel_id?: string
          updated_at?: string
          user_id?: string
        }
        Relationships: []
      }
      member_onboardings: {
        Row: {
          id: string
          tenant_id: string
          user_id: string
          locale: string
          channel_id: string | null
          project_id: string | null
          agent_manager_slug: string | null
          project_manager_slug: string | null
          office_agent_slug: string | null
          table_id: string | null
          setup_state: string
          step: string
          error_code: string | null
          lease_until: string | null
          lease_token: string | null
          created_at: string
          updated_at: string
          generation_request_id: string | null
          generation_run_id: string | null
          generation_state: string
          generation_object_id: string | null
          generation_error: string | null
          generation_snapshot: Json | null
        }
        Insert: {
          id?: string
          tenant_id: string
          user_id: string
          locale?: string
          channel_id?: string | null
          project_id?: string | null
          agent_manager_slug?: string | null
          project_manager_slug?: string | null
          office_agent_slug?: string | null
          table_id?: string | null
          setup_state?: string
          step?: string
          error_code?: string | null
          lease_until?: string | null
          lease_token?: string | null
          created_at?: string
          updated_at?: string
          generation_request_id?: string | null
          generation_run_id?: string | null
          generation_state?: string
          generation_object_id?: string | null
          generation_error?: string | null
          generation_snapshot?: Json | null
        }
        Update: {
          id?: string
          tenant_id?: string
          user_id?: string
          locale?: string
          channel_id?: string | null
          project_id?: string | null
          agent_manager_slug?: string | null
          project_manager_slug?: string | null
          office_agent_slug?: string | null
          table_id?: string | null
          setup_state?: string
          step?: string
          error_code?: string | null
          lease_until?: string | null
          lease_token?: string | null
          created_at?: string
          updated_at?: string
          generation_request_id?: string | null
          generation_run_id?: string | null
          generation_state?: string
          generation_object_id?: string | null
          generation_error?: string | null
          generation_snapshot?: Json | null
        }
        Relationships: [{ foreignKeyName: "member_onboardings_tenant_id_fkey"; columns: ["tenant_id"]; isOneToOne: false; referencedRelation: "tenants"; referencedColumns: ["id"] }]
      }
      member_presence: {
        Row: {
          tenant_id: string
          user_id: string
          last_seen_at: string
        }
        Insert: {
          tenant_id: string
          user_id: string
          last_seen_at: string
        }
        Update: {
          tenant_id?: string
          user_id?: string
          last_seen_at?: string
        }
        Relationships: [{ foreignKeyName: "member_presence_membership_fkey"; columns: ["tenant_id", "user_id"]; isOneToOne: true; referencedRelation: "tenant_members"; referencedColumns: ["tenant_id", "user_id"] }]
      }
      observability_archive_partitions: {
        Row: {
          bytes: number
          created_at: string
          day: string
          domain: string
          id: string
          r2_key: string
          rows: number
          tenant_id: string
        }
        Insert: {
          bytes: number
          created_at?: string
          day: string
          domain: string
          id?: string
          r2_key: string
          rows: number
          tenant_id: string
        }
        Update: {
          bytes?: number
          created_at?: string
          day?: string
          domain?: string
          id?: string
          r2_key?: string
          rows?: number
          tenant_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "observability_archive_partitions_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      observability_daily_usage: {
        Row: {
          agent_slug: string
          created_at: string
          day: string
          error_runs: number
          input_tokens: number
          output_tokens: number
          runs: number
          source: string
          tenant_id: string
          updated_at: string
        }
        Insert: {
          agent_slug?: string
          created_at?: string
          day: string
          error_runs?: number
          input_tokens?: number
          output_tokens?: number
          runs?: number
          source?: string
          tenant_id: string
          updated_at?: string
        }
        Update: {
          agent_slug?: string
          created_at?: string
          day?: string
          error_runs?: number
          input_tokens?: number
          output_tokens?: number
          runs?: number
          source?: string
          tenant_id?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "observability_daily_usage_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      org_chart_layouts: {
        Row: {
          offsets: Json
          tenant_id: string
          updated_at: string
          user_id: string
        }
        Insert: {
          offsets?: Json
          tenant_id: string
          updated_at?: string
          user_id: string
        }
        Update: {
          offsets?: Json
          tenant_id?: string
          updated_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "org_chart_layouts_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      pending_approvals: {
        Row: {
          agent_id: string | null
          decided_at: string | null
          decider: string | null
          diff_preview: string | null
          expires_at: string | null
          id: string
          kind: string
          requested_at: string
          requester: string | null
          resource: string | null
          risk: string | null
          run_id: string | null
          session_id: string | null
          status: string
          tenant_id: string
          tool_call_id: string | null
        }
        Insert: {
          agent_id?: string | null
          decided_at?: string | null
          decider?: string | null
          diff_preview?: string | null
          expires_at?: string | null
          id?: string
          kind: string
          requested_at?: string
          requester?: string | null
          resource?: string | null
          risk?: string | null
          run_id?: string | null
          session_id?: string | null
          status?: string
          tenant_id: string
          tool_call_id?: string | null
        }
        Update: {
          agent_id?: string | null
          decided_at?: string | null
          decider?: string | null
          diff_preview?: string | null
          expires_at?: string | null
          id?: string
          kind?: string
          requested_at?: string
          requester?: string | null
          resource?: string | null
          risk?: string | null
          run_id?: string | null
          session_id?: string | null
          status?: string
          tenant_id?: string
          tool_call_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "pending_approvals_agent_id_fkey"
            columns: ["agent_id"]
            isOneToOne: false
            referencedRelation: "agents"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "pending_approvals_session_id_fkey"
            columns: ["session_id"]
            isOneToOne: false
            referencedRelation: "chat_sessions"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "pending_approvals_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      project_comments: {
        Row: {
          card: Json | null
          seq: number | null
          status: string
          turn_id: string | null
          agent_id: string | null
          anchor_kind: string
          anchor_ref: string
          author_id: string | null
          body: string
          created_at: string
          id: string
          parent_id: string | null
          project_id: string
          reactions: Json
          resolved_at: string | null
          resolved_by: string | null
          tenant_id: string
          updated_at: string
        }
        Insert: {
          card?: Json | null
          seq?: number | null
          status?: string
          turn_id?: string | null
          agent_id?: string | null
          anchor_kind: string
          anchor_ref: string
          author_id?: string | null
          body: string
          created_at?: string
          id?: string
          parent_id?: string | null
          project_id: string
          reactions?: Json
          resolved_at?: string | null
          resolved_by?: string | null
          tenant_id: string
          updated_at?: string
        }
        Update: {
          card?: Json | null
          seq?: number | null
          status?: string
          turn_id?: string | null
          agent_id?: string | null
          anchor_kind?: string
          anchor_ref?: string
          author_id?: string | null
          body?: string
          created_at?: string
          id?: string
          parent_id?: string | null
          project_id?: string
          reactions?: Json
          resolved_at?: string | null
          resolved_by?: string | null
          tenant_id?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "project_comments_agent_id_fkey"
            columns: ["agent_id"]
            isOneToOne: false
            referencedRelation: "agents"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "project_comments_parent_id_fkey"
            columns: ["parent_id"]
            isOneToOne: false
            referencedRelation: "project_comments"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "project_comments_project_id_fkey"
            columns: ["project_id"]
            isOneToOne: false
            referencedRelation: "task_projects"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "project_comments_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      project_members: {
        Row: {
          agent_slug: string | null
          created_at: string
          id: string
          member_key: string | null
          member_kind: string
          project_id: string
          role: string
          tenant_id: string
          user_id: string | null
        }
        Insert: {
          agent_slug?: string | null
          created_at?: string
          id?: string
          member_key?: string | null
          member_kind: string
          project_id: string
          role: string
          tenant_id: string
          user_id?: string | null
        }
        Update: {
          agent_slug?: string | null
          created_at?: string
          id?: string
          member_key?: string | null
          member_kind?: string
          project_id?: string
          role?: string
          tenant_id?: string
          user_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "project_members_project_id_fkey"
            columns: ["project_id"]
            isOneToOne: false
            referencedRelation: "task_projects"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "project_members_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      project_page_publications: {
        Row: {
          created_at: string
          created_by: string | null
          id: string
          path: string
          project_id: string
          public_id: string
          tenant_id: string
        }
        Insert: {
          created_at?: string
          created_by?: string | null
          id?: string
          path: string
          project_id: string
          public_id: string
          tenant_id: string
        }
        Update: {
          created_at?: string
          created_by?: string | null
          id?: string
          path?: string
          project_id?: string
          public_id?: string
          tenant_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "project_page_publications_project_id_fkey"
            columns: ["project_id"]
            isOneToOne: false
            referencedRelation: "task_projects"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "project_page_publications_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      project_topics: {
        Row: {
          archived_at: string | null
          created_at: string
          created_by: string | null
          id: string
          is_default: boolean
          last_message_at: string | null
          name: string
          project_id: string
          purpose: string | null
          slug: string
          tenant_id: string
          updated_at: string
        }
        Insert: {
          archived_at?: string | null
          created_at?: string
          created_by?: string | null
          id?: string
          is_default?: boolean
          last_message_at?: string | null
          name: string
          project_id: string
          purpose?: string | null
          slug: string
          tenant_id: string
          updated_at?: string
        }
        Update: {
          archived_at?: string | null
          created_at?: string
          created_by?: string | null
          id?: string
          is_default?: boolean
          last_message_at?: string | null
          name?: string
          project_id?: string
          purpose?: string | null
          slug?: string
          tenant_id?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "project_topics_project_id_fkey"
            columns: ["project_id"]
            isOneToOne: false
            referencedRelation: "task_projects"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "project_topics_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      runtime_email_sends: {
        Row: {
          agent_slug: string | null
          created_at: string
          id: string
          provider_message_id: string
          recipient_count: number
          recipients: Json
          subject: string
          tenant_id: string
        }
        Insert: {
          agent_slug?: string | null
          created_at?: string
          id?: string
          provider_message_id?: string
          recipient_count: number
          recipients: Json
          subject: string
          tenant_id: string
        }
        Update: {
          agent_slug?: string | null
          created_at?: string
          id?: string
          provider_message_id?: string
          recipient_count?: number
          recipients?: Json
          subject?: string
          tenant_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "runtime_email_sends_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      runtime_images: {
        Row: {
          channel: string
          created_at: string
          digest: string | null
          git_sha: string | null
          id: string
          image_ref: string
          is_latest: boolean
          rollout_stage: string
          rollout_stage_at: string | null
          updated_at: string
          version: string
        }
        Insert: {
          channel?: string
          created_at?: string
          digest?: string | null
          git_sha?: string | null
          id?: string
          image_ref: string
          is_latest?: boolean
          rollout_stage?: string
          rollout_stage_at?: string | null
          updated_at?: string
          version: string
        }
        Update: {
          channel?: string
          created_at?: string
          digest?: string | null
          git_sha?: string | null
          id?: string
          image_ref?: string
          is_latest?: boolean
          rollout_stage?: string
          rollout_stage_at?: string | null
          updated_at?: string
          version?: string
        }
        Relationships: []
      }
      runtime_line_notifies: {
        Row: {
          agent_slug: string | null
          created_at: string
          id: string
          recipient_line_user_id: string
          recipient_user_id: string | null
          tenant_id: string
          text_length: number
        }
        Insert: {
          agent_slug?: string | null
          created_at?: string
          id?: string
          recipient_line_user_id: string
          recipient_user_id?: string | null
          tenant_id: string
          text_length?: number
        }
        Update: {
          agent_slug?: string | null
          created_at?: string
          id?: string
          recipient_line_user_id?: string
          recipient_user_id?: string | null
          tenant_id?: string
          text_length?: number
        }
        Relationships: [
          {
            foreignKeyName: "runtime_line_notifies_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      runtime_tool_installs: {
        Row: {
          completed_at: string | null
          created_at: string
          id: string
          last_error: string | null
          last_heartbeat_at: string
          metadata: Json
          stage: string | null
          started_at: string
          started_by: string | null
          status: string
          tenant_id: string
          tool_key: string
          updated_at: string
        }
        Insert: {
          completed_at?: string | null
          created_at?: string
          id?: string
          last_error?: string | null
          last_heartbeat_at?: string
          metadata?: Json
          stage?: string | null
          started_at?: string
          started_by?: string | null
          status?: string
          tenant_id: string
          tool_key: string
          updated_at?: string
        }
        Update: {
          completed_at?: string | null
          created_at?: string
          id?: string
          last_error?: string | null
          last_heartbeat_at?: string
          metadata?: Json
          stage?: string | null
          started_at?: string
          started_by?: string | null
          status?: string
          tenant_id?: string
          tool_key?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "runtime_tool_installs_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      slack_config_tokens: {
        Row: {
          access_token: string | null
          access_token_expires_at: string | null
          id: number
          refresh_token: string
          rotated_at: string | null
          updated_at: string
        }
        Insert: {
          access_token?: string | null
          access_token_expires_at?: string | null
          id?: number
          refresh_token: string
          rotated_at?: string | null
          updated_at?: string
        }
        Update: {
          access_token?: string | null
          access_token_expires_at?: string | null
          id?: number
          refresh_token?: string
          rotated_at?: string | null
          updated_at?: string
        }
        Relationships: []
      }
      task_comments: {
        Row: {
          card: Json | null
          seq: number | null
          status: string
          turn_id: string | null
          agent_id: string | null
          author_id: string | null
          body: string
          created_at: string
          id: string
          parent_id: string | null
          reactions: Json
          tenant_id: string
          ticket_id: string
          updated_at: string
        }
        Insert: {
          card?: Json | null
          seq?: number | null
          status?: string
          turn_id?: string | null
          agent_id?: string | null
          author_id?: string | null
          body: string
          created_at?: string
          id?: string
          parent_id?: string | null
          reactions?: Json
          tenant_id: string
          ticket_id: string
          updated_at?: string
        }
        Update: {
          card?: Json | null
          seq?: number | null
          status?: string
          turn_id?: string | null
          agent_id?: string | null
          author_id?: string | null
          body?: string
          created_at?: string
          id?: string
          parent_id?: string | null
          reactions?: Json
          tenant_id?: string
          ticket_id?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "task_comments_agent_id_fkey"
            columns: ["agent_id"]
            isOneToOne: false
            referencedRelation: "agents"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "task_comments_parent_id_fkey"
            columns: ["parent_id"]
            isOneToOne: false
            referencedRelation: "task_comments"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "task_comments_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "task_comments_ticket_id_fkey"
            columns: ["ticket_id"]
            isOneToOne: false
            referencedRelation: "task_tickets"
            referencedColumns: ["id"]
          },
        ]
      }
      specialist_setup_projects: {
        Row: { tenant_id: string; user_id: string; agent_id: string; project_id: string; revision: string }
        Insert: { tenant_id: string; user_id: string; agent_id: string; project_id: string; revision: string }
        Update: { project_id?: string; revision?: string }
        Relationships: []
      }
      task_projects: {
        Row: {
          agent_engine: string
          always_on: boolean
          archived_at: string | null
          color: string | null
          created_at: string
          created_by: string | null
          description: string | null
          icon: string | null
          id: string
          name: string
          search_mode: string | null
          tenant_id: string
          updated_at: string
        }
        Insert: {
          agent_engine?: string
          always_on?: boolean
          archived_at?: string | null
          color?: string | null
          created_at?: string
          created_by?: string | null
          description?: string | null
          icon?: string | null
          id?: string
          name: string
          search_mode?: string | null
          tenant_id: string
          updated_at?: string
        }
        Update: {
          agent_engine?: string
          always_on?: boolean
          archived_at?: string | null
          color?: string | null
          created_at?: string
          created_by?: string | null
          description?: string | null
          icon?: string | null
          id?: string
          name?: string
          search_mode?: string | null
          tenant_id?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "task_projects_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      task_ticket_assignees: {
        Row: {
          agent_id: string | null
          assignee_type: string
          created_at: string
          id: string
          tenant_id: string
          ticket_id: string
          user_id: string | null
        }
        Insert: {
          agent_id?: string | null
          assignee_type: string
          created_at?: string
          id?: string
          tenant_id: string
          ticket_id: string
          user_id?: string | null
        }
        Update: {
          agent_id?: string | null
          assignee_type?: string
          created_at?: string
          id?: string
          tenant_id?: string
          ticket_id?: string
          user_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "task_ticket_assignees_agent_id_fkey"
            columns: ["agent_id"]
            isOneToOne: false
            referencedRelation: "agents"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "task_ticket_assignees_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "task_ticket_assignees_ticket_id_fkey"
            columns: ["ticket_id"]
            isOneToOne: false
            referencedRelation: "task_tickets"
            referencedColumns: ["id"]
          },
        ]
      }
      task_tickets: {
        Row: {
          agent_engine: string
          assignee_agent_id: string | null
          assignee_type: string
          assignee_user_id: string | null
          created_at: string
          created_by: string | null
          cron: string | null
          description: string | null
          id: string
          last_run_at: string | null
          last_run_error: string | null
          linked_session_id: string | null
          priority: string
          project_id: string | null
          result_target: Json | null
          run_status: string | null
          start_at: string | null
          status: string
          tenant_id: string
          title: string
          trigger_kind: string
          updated_at: string
          watch_folder_id: string | null
          watch_last_seen_at: string | null
        }
        Insert: {
          agent_engine?: string
          assignee_agent_id?: string | null
          assignee_type?: string
          assignee_user_id?: string | null
          created_at?: string
          created_by?: string | null
          cron?: string | null
          description?: string | null
          id?: string
          last_run_at?: string | null
          last_run_error?: string | null
          linked_session_id?: string | null
          priority?: string
          project_id?: string | null
          result_target?: Json | null
          run_status?: string | null
          start_at?: string | null
          status?: string
          tenant_id: string
          title: string
          trigger_kind?: string
          updated_at?: string
          watch_folder_id?: string | null
          watch_last_seen_at?: string | null
        }
        Update: {
          agent_engine?: string
          assignee_agent_id?: string | null
          assignee_type?: string
          assignee_user_id?: string | null
          created_at?: string
          created_by?: string | null
          cron?: string | null
          description?: string | null
          id?: string
          last_run_at?: string | null
          last_run_error?: string | null
          linked_session_id?: string | null
          priority?: string
          project_id?: string | null
          result_target?: Json | null
          run_status?: string | null
          start_at?: string | null
          status?: string
          tenant_id?: string
          title?: string
          trigger_kind?: string
          updated_at?: string
          watch_folder_id?: string | null
          watch_last_seen_at?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "task_tickets_assignee_agent_id_fkey"
            columns: ["assignee_agent_id"]
            isOneToOne: false
            referencedRelation: "agents"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "task_tickets_linked_session_id_fkey"
            columns: ["linked_session_id"]
            isOneToOne: false
            referencedRelation: "chat_sessions"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "task_tickets_project_id_fkey"
            columns: ["project_id"]
            isOneToOne: false
            referencedRelation: "task_projects"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "task_tickets_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "task_tickets_watch_folder_id_fkey"
            columns: ["watch_folder_id"]
            isOneToOne: false
            referencedRelation: "drive_objects"
            referencedColumns: ["id"]
          },
        ]
      }
      tenant_catalog_installs: {
        Row: {
          catalog_item_id: string
          created_at: string
          id: string
          installed_at: string | null
          installed_version: string | null
          last_error: string | null
          mcp_client_id: string | null
          metadata: Json
          runtime_ref: string | null
          status: string
          tenant_id: string
          updated_at: string
        }
        Insert: {
          catalog_item_id: string
          created_at?: string
          id?: string
          installed_at?: string | null
          installed_version?: string | null
          last_error?: string | null
          mcp_client_id?: string | null
          metadata?: Json
          runtime_ref?: string | null
          status?: string
          tenant_id: string
          updated_at?: string
        }
        Update: {
          catalog_item_id?: string
          created_at?: string
          id?: string
          installed_at?: string | null
          installed_version?: string | null
          last_error?: string | null
          mcp_client_id?: string | null
          metadata?: Json
          runtime_ref?: string | null
          status?: string
          tenant_id?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "tenant_catalog_installs_catalog_item_id_fkey"
            columns: ["catalog_item_id"]
            isOneToOne: false
            referencedRelation: "global_catalog_items"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "tenant_catalog_installs_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      tenant_health: {
        Row: {
          gateway_health: string | null
          last_awake_at: string | null
          last_checked_at: string | null
          last_error: string | null
          last_runtime_heartbeat_at: string | null
          resume_latency_ms: number | null
          runtime_state: string | null
          storage_usage_bytes: number | null
          tenant_id: string
        }
        Insert: {
          gateway_health?: string | null
          last_awake_at?: string | null
          last_checked_at?: string | null
          last_error?: string | null
          last_runtime_heartbeat_at?: string | null
          resume_latency_ms?: number | null
          runtime_state?: string | null
          storage_usage_bytes?: number | null
          tenant_id: string
        }
        Update: {
          gateway_health?: string | null
          last_awake_at?: string | null
          last_checked_at?: string | null
          last_error?: string | null
          last_runtime_heartbeat_at?: string | null
          resume_latency_ms?: number | null
          runtime_state?: string | null
          storage_usage_bytes?: number | null
          tenant_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "tenant_health_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: true
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      tenant_invitations: {
        Row: {
          accepted_at: string | null
          accepted_by: string | null
          created_at: string
          email: string
          expires_at: string
          id: string
          invited_by: string | null
          role: string
          status: string
          tenant_id: string
          token: string
        }
        Insert: {
          accepted_at?: string | null
          accepted_by?: string | null
          created_at?: string
          email: string
          expires_at?: string
          id?: string
          invited_by?: string | null
          role?: string
          status?: string
          tenant_id: string
          token: string
        }
        Update: {
          accepted_at?: string | null
          accepted_by?: string | null
          created_at?: string
          email?: string
          expires_at?: string
          id?: string
          invited_by?: string | null
          role?: string
          status?: string
          tenant_id?: string
          token?: string
        }
        Relationships: [
          {
            foreignKeyName: "tenant_invitations_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      tenant_llm_oauth_creds: {
        Row: {
          account_email: string | null
          account_id: string | null
          agent_id: string | null
          connected_by_user_id: string | null
          created_at: string
          error: string | null
          google_oauth_pending: Json | null
          id: string
          oauth_data_enc: Json | null
          owner_user_id: string | null
          pairing_code: string | null
          pairing_expires_at: string | null
          plan_type: string | null
          provider: string
          status: string
          tenant_id: string
          updated_at: string
        }
        Insert: {
          account_email?: string | null
          account_id?: string | null
          agent_id?: string | null
          connected_by_user_id?: string | null
          created_at?: string
          error?: string | null
          google_oauth_pending?: Json | null
          id?: string
          oauth_data_enc?: Json | null
          owner_user_id?: string | null
          pairing_code?: string | null
          pairing_expires_at?: string | null
          plan_type?: string | null
          provider?: string
          status?: string
          tenant_id: string
          updated_at?: string
        }
        Update: {
          account_email?: string | null
          account_id?: string | null
          agent_id?: string | null
          connected_by_user_id?: string | null
          created_at?: string
          error?: string | null
          google_oauth_pending?: Json | null
          id?: string
          oauth_data_enc?: Json | null
          owner_user_id?: string | null
          pairing_code?: string | null
          pairing_expires_at?: string | null
          plan_type?: string | null
          provider?: string
          status?: string
          tenant_id?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "tenant_llm_oauth_creds_agent_id_fkey"
            columns: ["agent_id"]
            isOneToOne: false
            referencedRelation: "agents"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "tenant_llm_oauth_creds_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      tenant_members: {
        Row: {
          created_at: string
          role: string
          tenant_id: string
          user_id: string
        }
        Insert: {
          created_at?: string
          role?: string
          tenant_id: string
          user_id: string
        }
        Update: {
          created_at?: string
          role?: string
          tenant_id?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "tenant_members_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      tenant_snapshots: {
        Row: {
          created_at: string
          id: string
          r2_key: string
          scope: string
          size_bytes: number | null
          tenant_id: string
        }
        Insert: {
          created_at?: string
          id?: string
          r2_key: string
          scope?: string
          size_bytes?: number | null
          tenant_id: string
        }
        Update: {
          created_at?: string
          id?: string
          r2_key?: string
          scope?: string
          size_bytes?: number | null
          tenant_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "tenant_snapshots_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      tenants: {
        Row: {
          codex_fallback_model: string | null
          created_at: string
          drive_storage_cap_gb: number
          edition: string
          fleet_canary: boolean
          id: string
          name: string
          seed_model_provider: string | null
          slug: string
          updated_at: string
        }
        Insert: {
          codex_fallback_model?: string | null
          created_at?: string
          drive_storage_cap_gb?: number
          edition?: string
          fleet_canary?: boolean
          id?: string
          name?: string
          seed_model_provider?: string | null
          slug: string
          updated_at?: string
        }
        Update: {
          codex_fallback_model?: string | null
          created_at?: string
          drive_storage_cap_gb?: number
          edition?: string
          fleet_canary?: boolean
          id?: string
          name?: string
          seed_model_provider?: string | null
          slug?: string
          updated_at?: string
        }
        Relationships: []
      }
      tiktok_post_forms: {
        Row: {
          account_open_id: string
          agent_id: string
          created_at: string
          id: string
          input: Json
          result: Json | null
          status: string
          submitted_by: string | null
          tenant_id: string
          video_sha256: string
        }
        Insert: {
          account_open_id: string
          agent_id: string
          created_at?: string
          id?: string
          input: Json
          result?: Json | null
          status?: string
          submitted_by?: string | null
          tenant_id: string
          video_sha256: string
        }
        Update: {
          account_open_id?: string
          agent_id?: string
          created_at?: string
          id?: string
          input?: Json
          result?: Json | null
          status?: string
          submitted_by?: string | null
          tenant_id?: string
          video_sha256?: string
        }
        Relationships: [
          {
            foreignKeyName: "tiktok_post_forms_agent_id_fkey"
            columns: ["agent_id"]
            isOneToOne: false
            referencedRelation: "agents"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "tiktok_post_forms_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      tiktok_post_settings: {
        Row: {
          agent_id: string
          approval_id: string
          created_at: string
          created_by: string | null
          id: string
          post_key: string
          settings: Json
          tenant_id: string
        }
        Insert: {
          agent_id: string
          approval_id: string
          created_at?: string
          created_by?: string | null
          id?: string
          post_key: string
          settings: Json
          tenant_id: string
        }
        Update: {
          agent_id?: string
          approval_id?: string
          created_at?: string
          created_by?: string | null
          id?: string
          post_key?: string
          settings?: Json
          tenant_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "tiktok_post_settings_agent_id_fkey"
            columns: ["agent_id"]
            isOneToOne: false
            referencedRelation: "agents"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "tiktok_post_settings_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      usage_rollups: {
        Row: {
          agent_id: string | null
          estimated_cost_cents: number | null
          id: string
          tenant_id: string
          tokens_in: number | null
          tokens_out: number | null
          tool_calls: number | null
          window_end: string
          window_start: string
        }
        Insert: {
          agent_id?: string | null
          estimated_cost_cents?: number | null
          id?: string
          tenant_id: string
          tokens_in?: number | null
          tokens_out?: number | null
          tool_calls?: number | null
          window_end: string
          window_start: string
        }
        Update: {
          agent_id?: string | null
          estimated_cost_cents?: number | null
          id?: string
          tenant_id?: string
          tokens_in?: number | null
          tokens_out?: number | null
          tool_calls?: number | null
          window_end?: string
          window_start?: string
        }
        Relationships: [
          {
            foreignKeyName: "usage_rollups_agent_id_fkey"
            columns: ["agent_id"]
            isOneToOne: false
            referencedRelation: "agents"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "usage_rollups_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      workspace_runtime_secrets: {
        Row: {
          created_at: string
          llm_proxy_token_generation: number
          runtime_auth_secret: string | null
          tenant_id: string
          updated_at: string
          webhook_secret: string | null
        }
        Insert: {
          created_at?: string
          llm_proxy_token_generation?: number
          runtime_auth_secret?: string | null
          tenant_id: string
          updated_at?: string
          webhook_secret?: string | null
        }
        Update: {
          created_at?: string
          llm_proxy_token_generation?: number
          runtime_auth_secret?: string | null
          tenant_id?: string
          updated_at?: string
          webhook_secret?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "workspace_runtime_secrets_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: true
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      workspace_file_publications: {
        Row: {
          agent_slug: string
          created_at: string
          filename: string
          id: string
          mime_type: string
          owner_user_id: string
          path: string
          public_id: string
          r2_key: string
          size_bytes: number
          tenant_id: string
          updated_at: string
        }
        Insert: {
          agent_slug: string
          created_at?: string
          filename: string
          id?: string
          mime_type: string
          owner_user_id: string
          path: string
          public_id: string
          r2_key: string
          size_bytes: number
          tenant_id: string
          updated_at?: string
        }
        Update: {
          agent_slug?: string
          created_at?: string
          filename?: string
          id?: string
          mime_type?: string
          owner_user_id?: string
          path?: string
          public_id?: string
          r2_key?: string
          size_bytes?: number
          tenant_id?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "workspace_file_publications_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "workspace_file_publications_tenant_id_owner_user_id_fkey"
            columns: ["tenant_id", "owner_user_id"]
            isOneToOne: false
            referencedRelation: "tenant_members"
            referencedColumns: ["tenant_id", "user_id"]
          },
        ]
      }
      workspace_runtimes: {
        Row: {
          auto_sleep_enabled: boolean
          auto_sleep_schedule: Json | null
          auto_update_window: Json | null
          baseline_checkpoint: string | null
          burn_cap_cents: number | null
          created_at: string
          desired_state: string
          image_pinned: boolean
          last_active_at: string | null
          last_log_sweep_at: string | null
          last_observability_sweep_at: string | null
          log_retention_days: number | null
          observability_retention_days: number | null
          provider_metadata: Json
          provider_runtime_id: string | null
          region: string | null
          runtime_auth_secret: string | null
          runtime_image_deployed_at: string | null
          runtime_image_digest: string | null
          runtime_image_prev_ref: string | null
          runtime_image_ref: string | null
          runtime_provider: string
          runtime_update_error: string | null
          runtime_update_finished_at: string | null
          runtime_update_started_at: string | null
          runtime_update_status: string
          runtime_url: string | null
          sleeping: boolean
          status: string
          task_dispatcher_at: string | null
          tenant_id: string
          updated_at: string
          webhook_secret: string | null
        }
        Insert: {
          auto_sleep_enabled?: boolean
          auto_sleep_schedule?: Json | null
          auto_update_window?: Json | null
          baseline_checkpoint?: string | null
          burn_cap_cents?: number | null
          created_at?: string
          desired_state?: string
          image_pinned?: boolean
          last_active_at?: string | null
          last_log_sweep_at?: string | null
          last_observability_sweep_at?: string | null
          log_retention_days?: number | null
          observability_retention_days?: number | null
          provider_metadata?: Json
          provider_runtime_id?: string | null
          region?: string | null
          runtime_auth_secret?: string | null
          runtime_image_deployed_at?: string | null
          runtime_image_digest?: string | null
          runtime_image_prev_ref?: string | null
          runtime_image_ref?: string | null
          runtime_provider: string
          runtime_update_error?: string | null
          runtime_update_finished_at?: string | null
          runtime_update_started_at?: string | null
          runtime_update_status?: string
          runtime_url?: string | null
          sleeping?: boolean
          status?: string
          task_dispatcher_at?: string | null
          tenant_id: string
          updated_at?: string
          webhook_secret?: string | null
        }
        Update: {
          auto_sleep_enabled?: boolean
          auto_sleep_schedule?: Json | null
          auto_update_window?: Json | null
          baseline_checkpoint?: string | null
          burn_cap_cents?: number | null
          created_at?: string
          desired_state?: string
          image_pinned?: boolean
          last_active_at?: string | null
          last_log_sweep_at?: string | null
          last_observability_sweep_at?: string | null
          log_retention_days?: number | null
          observability_retention_days?: number | null
          provider_metadata?: Json
          provider_runtime_id?: string | null
          region?: string | null
          runtime_auth_secret?: string | null
          runtime_image_deployed_at?: string | null
          runtime_image_digest?: string | null
          runtime_image_prev_ref?: string | null
          runtime_image_ref?: string | null
          runtime_provider?: string
          runtime_update_error?: string | null
          runtime_update_finished_at?: string | null
          runtime_update_started_at?: string | null
          runtime_update_status?: string
          runtime_url?: string | null
          sleeping?: boolean
          status?: string
          task_dispatcher_at?: string | null
          tenant_id?: string
          updated_at?: string
          webhook_secret?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "workspace_runtimes_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: true
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
      workspace_skills: {
        Row: {
          active_version_number: number | null
          created_at: string
          created_by_agent_slug: string | null
          updated_by_user_id: string | null
          updated_by_agent_slug: string | null
          created_by_user_id: string | null
          description: string | null
          is_default: boolean
          name: string
          skill_id: string
          source: string
          tenant_id: string
          updated_at: string
          version_count: number | null
        }
        Insert: {
          active_version_number?: number | null
          created_at?: string
          created_by_agent_slug?: string | null
          updated_by_user_id?: string | null
          updated_by_agent_slug?: string | null
          created_by_user_id?: string | null
          description?: string | null
          is_default?: boolean
          name?: string
          skill_id: string
          source?: string
          tenant_id: string
          updated_at?: string
          version_count?: number | null
        }
        Update: {
          active_version_number?: number | null
          created_at?: string
          created_by_agent_slug?: string | null
          updated_by_user_id?: string | null
          updated_by_agent_slug?: string | null
          created_by_user_id?: string | null
          description?: string | null
          is_default?: boolean
          name?: string
          skill_id?: string
          source?: string
          tenant_id?: string
          updated_at?: string
          version_count?: number | null
        }
        Relationships: [
          {
            foreignKeyName: "workspace_skills_tenant_id_fkey"
            columns: ["tenant_id"]
            isOneToOne: false
            referencedRelation: "tenants"
            referencedColumns: ["id"]
          },
        ]
      }
    }
    Views: {
      [_ in never]: never
    }
    Functions: {
      list_project_chats: {
        Args: {
          p_limit?: number
          p_offset?: number
          p_project_id?: string
          p_search?: string
          p_tenant_id: string
          p_user_id: string
        }
        Returns: {
          anchor_kind: string
          anchor_ref: string
          last_message_at: string
          preview: string
          project_id: string
          project_name: string
          title: string
        }[]
      }
      search_feed_messages: {
        Args: {
          p_author?: string
          p_author_kind?: string
          p_before?: string
          p_before_id?: string
          p_before_rank?: number
          p_channels: string[]
          p_limit?: number
          p_query: string
          p_tenant: string
          p_user: string
        }
        Returns: {
          channel_id: string
          created_at: string
          id: string
          match_rank: number
        }[]
      }
      feed_thread_inbox: { Args: { p_tenant: string; p_user: string; p_channels: string[]; p_before?: string; p_before_id?: string }; Returns: { id: string; channel_id: string; last_activity_at: string; reply_count: number; has_unread: boolean }[] }
      replace_agent_member_grants: { Args: { p_tenant: string; p_agent: string; p_grants: Json }; Returns: undefined }
      set_agent_chat_history_sharing: { Args: { p_tenant: string; p_agent: string; p_owner: string; p_on: boolean }; Returns: string | null }
      mark_feed_visible: { Args: { p_tenant: string; p_user: string; p_channel: string; p_message: string; p_parent?: string }; Returns: undefined }
      feed_navigation_state: { Args: { p_tenant: string; p_user: string; p_channels: string[] }; Returns: { channel_id: string; last_read_at: string | null; has_unread: boolean; notification_mode: string }[] }
      feed_post_message: { Args: { p_tenant: string; p_channel: string; p_author: string; p_message_id: string | null; p_parent: string | null; p_body: string; p_agents: Json; p_locale: string }; Returns: Json }
      feed_message_turns: { Args: { p_message: string; p_agents: Json; p_requested_by: string | null; p_locale: string }; Returns: Json }
      agent_turns_claim: { Args: { p_limit: number; p_claim_seconds: number; p_tenant_cap: number; p_tenant?: string | null }; Returns: Json }
      agent_turn_delivered: { Args: { p_turn: string; p_message_ids: string[]; p_lease_seconds: number }; Returns: string | null }
      agent_turn_delivery_failed: { Args: { p_turn: string; p_error: string; p_retry_seconds: number; p_max_attempts: number; p_failure_body: string | null }; Returns: string | null }
      agent_turn_heartbeat: { Args: { p_turn: string; p_lease_seconds: number }; Returns: string | null }
      feed_agent_message_put: { Args: { p_turn: string; p_message: string; p_body: string; p_card: Json | null; p_final: boolean; p_lease_seconds: number }; Returns: Json }
      agent_turn_complete: { Args: { p_turn: string; p_outcome: string; p_error: string | null; p_failure_body: string | null }; Returns: Json }
      agent_turn_split: { Args: { p_turn: string; p_message: string; p_lease_seconds: number }; Returns: string }
      agent_turns_claim_expired: { Args: { p_limit: number; p_claim_seconds: number }; Returns: Json }
      agent_turn_extend_lease: { Args: { p_turn: string; p_lease_seconds: number }; Returns: string | null }
      agent_turn_redeliver: { Args: { p_turn: string; p_max_redeliveries: number; p_error: string | null; p_failure_body: string | null }; Returns: string | null }
      agent_turn_cancel: { Args: { p_turn: string }; Returns: Json }
      agent_turn_retry: { Args: { p_turn: string; p_user: string }; Returns: Json }
      project_post_comment: {
        Args: {
          p_tenant: string; p_project: string; p_anchor_kind: string; p_anchor_ref: string; p_author: string
          p_message_id: string | null; p_parent: string | null; p_body: string; p_agents: Json; p_locale: string
        }
        Returns: Json
      }
      ticket_post_comment: {
        Args: {
          p_tenant: string; p_ticket: string; p_author: string; p_message_id: string | null; p_parent: string | null
          p_body: string; p_agents: Json; p_locale: string
        }
        Returns: Json
      }
      agent_turn_chain: { Args: { p_turn: string; p_body: string | null; p_agents: Json }; Returns: Json }
      client_post_message: {
        Args: {
          p_computer: string; p_conversation: string; p_kind: string | null; p_title: string | null; p_message: string
          p_author: string; p_author_name: string | null; p_body: string; p_sent_at: string | null; p_recent: Json | null
          p_attachments: Json | null; p_agents: Json; p_locale: string; p_model?: string | null
        }
        Returns: Json
      }
      client_events_claim: { Args: { p_limit: number; p_claim_seconds: number; p_conversation?: string | null }; Returns: Json }
      client_event_settle: { Args: { p_event: string; p_delivered: boolean; p_error: string | null; p_retry_seconds: number | null }; Returns: undefined }
      client_events_prune: { Args: { p_before: string }; Returns: number }
      client_usage_summary: {
        Args: {
          p_client: string; p_mode: string; p_from: string; p_to: string; p_group: string | null
          p_computer: string | null; p_conversation: string | null; p_agent: string | null; p_author: string | null
          p_timezone: string; p_limit: number
        }
        Returns: {
          group_key: string; turns: number; provider: string; model: string
          model_calls: number; input_tokens: number; cached_input_tokens: number; cache_write_tokens: number
          output_tokens: number; reasoning_tokens: number; cost_usd: number | null; unpriced_rows: number; more: boolean
        }[]
      }
      client_card_settle: { Args: { p_link: string; p_account: string | null }; Returns: Json }
      client_card_start: { Args: { p_link: string }; Returns: string }
      client_computer_event: { Args: { p_computer: string; p_type: string; p_payload: Json | null }; Returns: string }
      client_computer_claim: {
        Args: { p_client: string; p_mode: string; p_external_id: string; p_name: string; p_locale: string; p_owner_email: string }
        Returns: Json
      }
      client_computer_tenant: { Args: { p_computer: string; p_slug: string; p_name: string }; Returns: string }
      discussion_events_prune: { Args: { p_before: string }; Returns: number }
      feed_events_prune: { Args: { p_before: string }; Returns: number }
      member_presence_touch: { Args: { p_tenant: string; p_user: string }; Returns: boolean }
      member_presence_snapshot: { Args: { p_tenant: string }; Returns: Json }
      embed_frame_ancestors: { Args: { p_slug: string }; Returns: string[] }
      is_tenant_admin: { Args: { t: string }; Returns: boolean }
      is_tenant_member: { Args: { t: string }; Returns: boolean }
      record_serverless_usage: {
        Args: {
          p_agent_id: string
          p_tenant_id: string
          p_tokens_in: number
          p_tokens_out: number
          p_window_end: string
          p_window_start: string
        }
        Returns: undefined
      }
      tenant_drive_used_bytes: {
        Args: { p_tenant_id: string }
        Returns: number
      }
    }
    Enums: {
      [_ in never]: never
    }
    CompositeTypes: {
      [_ in never]: never
    }
  }
}

type DatabaseWithoutInternals = Omit<Database, "__InternalSupabase">

type DefaultSchema = DatabaseWithoutInternals[Extract<keyof Database, "public">]

export type Tables<
  DefaultSchemaTableNameOrOptions extends
    | keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])
    : never = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
      DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])[TableName] extends {
      Row: infer R
    }
    ? R
    : never
  : DefaultSchemaTableNameOrOptions extends keyof (DefaultSchema["Tables"] &
        DefaultSchema["Views"])
    ? (DefaultSchema["Tables"] &
        DefaultSchema["Views"])[DefaultSchemaTableNameOrOptions] extends {
        Row: infer R
      }
      ? R
      : never
    : never

export type TablesInsert<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Insert: infer I
    }
    ? I
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Insert: infer I
      }
      ? I
      : never
    : never

export type TablesUpdate<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Update: infer U
    }
    ? U
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Update: infer U
      }
      ? U
      : never
    : never

export type Enums<
  DefaultSchemaEnumNameOrOptions extends
    | keyof DefaultSchema["Enums"]
    | { schema: keyof DatabaseWithoutInternals },
  EnumName extends DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
    : never = never,
> = DefaultSchemaEnumNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"][EnumName]
  : DefaultSchemaEnumNameOrOptions extends keyof DefaultSchema["Enums"]
    ? DefaultSchema["Enums"][DefaultSchemaEnumNameOrOptions]
    : never

export type CompositeTypes<
  PublicCompositeTypeNameOrOptions extends
    | keyof DefaultSchema["CompositeTypes"]
    | { schema: keyof DatabaseWithoutInternals },
  CompositeTypeName extends PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never = never,
> = PublicCompositeTypeNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"]
    ? DefaultSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions]
    : never

export const Constants = {
  graphql_public: {
    Enums: {},
  },
  public: {
    Enums: {},
  },
} as const

// ---- Manual aliases (kept below the generated content; re-append after `pnpm db:types`) ----

type PublicTables = Database["public"]["Tables"];

export type TaskTicketStatus = "backlog" | "in_progress" | "done";
export type TaskTicketPriority = "low" | "medium" | "high" | "urgent";
export type TaskTicketAssigneeType = "user" | "agent";
export type TaskTicketTriggerKind = "schedule" | "drive_watch";
export type TaskTicketRunStatus =
  | "pending"
  | "running"
  | "succeeded"
  | "failed"
  | "skipped";

export type AgentRow = PublicTables["agents"]["Row"];
export type DriveObjectRow = PublicTables["drive_objects"]["Row"];
export type GlobalCatalogItemRow = PublicTables["global_catalog_items"]["Row"];
export type RuntimeImageRow = PublicTables["runtime_images"]["Row"];
export type TaskCommentRow = PublicTables["task_comments"]["Row"];
export type TaskProjectRow = PublicTables["task_projects"]["Row"];
export type ProjectMemberRow = PublicTables["project_members"]["Row"];
export type ProjectCommentRow = PublicTables["project_comments"]["Row"];
export type ProjectTopicRow = PublicTables["project_topics"]["Row"];
export type FeedChannelRow = PublicTables["feed_channels"]["Row"];
export type FeedChannelMemberRow = PublicTables["feed_channel_members"]["Row"];
export type FeedMessageRow = PublicTables["feed_messages"]["Row"];
export type AgentTurnRow = PublicTables["agent_turns"]["Row"];
export type FeedReadStateRow = PublicTables["feed_read_state"]["Row"];
export type TaskTicketAssigneeRow = Omit<
  PublicTables["task_ticket_assignees"]["Row"],
  "assignee_type"
> & {
  assignee_type: TaskTicketAssigneeType;
};
export type TaskTicketRow = Omit<
  PublicTables["task_tickets"]["Row"],
  | "status"
  | "priority"
  | "assignee_type"
  | "trigger_kind"
  | "run_status"
> & {
  status: TaskTicketStatus;
  priority: TaskTicketPriority;
  assignee_type: TaskTicketAssigneeType;
  trigger_kind: TaskTicketTriggerKind;
  run_status: TaskTicketRunStatus | null;
};
export type TenantCatalogInstallRow =
  PublicTables["tenant_catalog_installs"]["Row"];
export type TenantHealthRow = PublicTables["tenant_health"]["Row"];
export type TenantRow = PublicTables["tenants"]["Row"];
export type WorkspaceRuntimeRow = PublicTables["workspace_runtimes"]["Row"];
export type RuntimeToolInstallRow =
  PublicTables["runtime_tool_installs"]["Row"];
export type ChannelConnectionRow =
  PublicTables["channel_connections"]["Row"];
