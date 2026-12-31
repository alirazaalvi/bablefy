export type Json = string | number | boolean | null | { [key: string]: Json | undefined } | Json[];

export type Database = {
  // Allows to automatically instantiate createClient with right options
  __InternalSupabase: { PostgrestVersion: "14.18" };

  public: {
    Tables: {
      persona_evaluations: {
        Row: {
          org_id: string;
          run_id: string;
          scope: Json;
          report: Json;
          created_at: string;
          updated_at: string;
        };
        ComputedFields: never;
        Insert: never;
        Update: never;
        Relationships: [
          {
            foreignKeyName: "persona_evaluations_org_id_fkey";
            columns: ["org_id"];
            isOneToOne: false;
            referencedRelation: "organizations";
            referencedColumns: ["id"];
          },
        ];
      };
      ai_attempts: {
        Row: {
          attempts: number;
          kind: string;
          last_error: string | null;
          translation_id: string;
          updated_at: string;
          value: string;
        };
        ComputedFields: never;
        Insert: {
          attempts?: number;
          kind: string;
          last_error?: string | null;
          translation_id: string;
          updated_at?: string;
          value?: string;
        };
        Update: {
          attempts?: number;
          kind?: string;
          last_error?: string | null;
          translation_id?: string;
          updated_at?: string;
          value?: string;
        };
        Relationships: [
          {
            foreignKeyName: "ai_attempts_translation_id_fkey";
            columns: ["translation_id"];
            isOneToOne: false;
            referencedRelation: "translations";
            referencedColumns: ["id"];
          },
        ];
      };
      ai_batch_items: {
        Row: {
          batch_id: string;
          kind: string;
          new_status: Database["public"]["Enums"]["translation_status"];
          new_value: string;
          prev_status: Database["public"]["Enums"]["translation_status"];
          prev_value: string;
          reverted_at: string | null;
          seq: number;
          translation_id: string;
        };
        ComputedFields: never;
        Insert: {
          batch_id: string;
          kind: string;
          new_status: Database["public"]["Enums"]["translation_status"];
          new_value: string;
          prev_status: Database["public"]["Enums"]["translation_status"];
          prev_value: string;
          reverted_at?: string | null;
          seq?: never;
          translation_id: string;
        };
        Update: {
          batch_id?: string;
          kind?: string;
          new_status?: Database["public"]["Enums"]["translation_status"];
          new_value?: string;
          prev_status?: Database["public"]["Enums"]["translation_status"];
          prev_value?: string;
          reverted_at?: string | null;
          seq?: never;
          translation_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "ai_batch_items_batch_id_fkey";
            columns: ["batch_id"];
            isOneToOne: false;
            referencedRelation: "ai_batches";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "ai_batch_items_translation_id_fkey";
            columns: ["translation_id"];
            isOneToOne: false;
            referencedRelation: "translations";
            referencedColumns: ["id"];
          },
        ];
      };
      ai_batches: {
        Row: {
          actor_id: string | null;
          created_at: string;
          id: string;
          label: string | null;
          last_undo: Json | null;
          org_id: string;
          project_id: string;
          source: string;
          undone_at: string | null;
          undone_by: string | null;
        };
        ComputedFields: never;
        Insert: {
          actor_id?: string | null;
          created_at?: string;
          id?: string;
          label?: string | null;
          last_undo?: Json | null;
          org_id: string;
          project_id: string;
          source: string;
          undone_at?: string | null;
          undone_by?: string | null;
        };
        Update: {
          actor_id?: string | null;
          created_at?: string;
          id?: string;
          label?: string | null;
          last_undo?: Json | null;
          org_id?: string;
          project_id?: string;
          source?: string;
          undone_at?: string | null;
          undone_by?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "ai_batches_org_id_fkey";
            columns: ["org_id"];
            isOneToOne: false;
            referencedRelation: "organizations";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "ai_batches_project_id_fkey";
            columns: ["project_id"];
            isOneToOne: false;
            referencedRelation: "projects";
            referencedColumns: ["id"];
          },
        ];
      };
      ai_corrections: {
        Row: {
          ai_value: string;
          created_at: string;
          embed_attempts: number;
          embed_checked_at: string | null;
          embedding: number[] | null;
          embedding_model: string | null;
          final_value: string;
          id: string;
          key_id: string;
          locale: string;
          org_id: string;
          project_id: string;
          source_text: string;
          translation_id: string;
          updated_at: string;
        };
        ComputedFields: never;
        Insert: {
          ai_value: string;
          created_at?: string;
          embed_attempts?: number;
          embed_checked_at?: string | null;
          embedding?: number[] | null;
          embedding_model?: string | null;
          final_value: string;
          id?: string;
          key_id: string;
          locale: string;
          org_id: string;
          project_id: string;
          source_text: string;
          translation_id: string;
          updated_at?: string;
        };
        Update: {
          ai_value?: string;
          created_at?: string;
          embed_attempts?: number;
          embed_checked_at?: string | null;
          embedding?: number[] | null;
          embedding_model?: string | null;
          final_value?: string;
          id?: string;
          key_id?: string;
          locale?: string;
          org_id?: string;
          project_id?: string;
          source_text?: string;
          translation_id?: string;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "ai_corrections_org_id_fkey";
            columns: ["org_id"];
            isOneToOne: false;
            referencedRelation: "organizations";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "ai_corrections_project_id_fkey";
            columns: ["project_id"];
            isOneToOne: false;
            referencedRelation: "projects";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "ai_corrections_translation_id_fkey";
            columns: ["translation_id"];
            isOneToOne: true;
            referencedRelation: "translations";
            referencedColumns: ["id"];
          },
        ];
      };
      ai_digests: {
        Row: {
          org_id: string;
          sent_at: string;
        };
        ComputedFields: never;
        Insert: {
          org_id: string;
          sent_at?: string;
        };
        Update: {
          org_id?: string;
          sent_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "ai_digests_org_id_fkey";
            columns: ["org_id"];
            isOneToOne: false;
            referencedRelation: "organizations";
            referencedColumns: ["id"];
          },
        ];
      };
      ai_generations: {
        Row: {
          context: NonNullable<Json>;
          created_at: string;
          id: string;
          key_source: string;
          locale: string;
          model: string;
          org_id: string;
          project_id: string;
          provider: string;
          safety: NonNullable<Json>;
          translation_id: string;
          value: string;
          via: string;
        };
        ComputedFields: never;
        Insert: {
          context?: NonNullable<Json>;
          created_at?: string;
          id?: string;
          key_source: string;
          locale: string;
          model: string;
          org_id: string;
          project_id: string;
          provider: string;
          safety?: NonNullable<Json>;
          translation_id: string;
          value: string;
          via: string;
        };
        Update: {
          context?: NonNullable<Json>;
          created_at?: string;
          id?: string;
          key_source?: string;
          locale?: string;
          model?: string;
          org_id?: string;
          project_id?: string;
          provider?: string;
          safety?: NonNullable<Json>;
          translation_id?: string;
          value?: string;
          via?: string;
        };
        Relationships: [
          {
            foreignKeyName: "ai_generations_org_id_fkey";
            columns: ["org_id"];
            isOneToOne: false;
            referencedRelation: "organizations";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "ai_generations_project_id_fkey";
            columns: ["project_id"];
            isOneToOne: false;
            referencedRelation: "projects";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "ai_generations_translation_id_fkey";
            columns: ["translation_id"];
            isOneToOne: false;
            referencedRelation: "translations";
            referencedColumns: ["id"];
          },
        ];
      };
      ai_routing: {
        Row: {
          judge_model: string | null;
          fallback_enabled: boolean;
          fallback_model: string | null;
          fast_model: string | null;
          org_id: string;
          updated_at: string;
        };
        ComputedFields: never;
        Insert: {
          judge_model?: string | null;
          fallback_enabled?: boolean;
          fallback_model?: string | null;
          fast_model?: string | null;
          org_id: string;
          updated_at?: string;
        };
        Update: {
          judge_model?: string | null;
          fallback_enabled?: boolean;
          fallback_model?: string | null;
          fast_model?: string | null;
          org_id?: string;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "ai_routing_org_id_fkey";
            columns: ["org_id"];
            isOneToOne: true;
            referencedRelation: "organizations";
            referencedColumns: ["id"];
          },
        ];
      };
      api_keys: {
        Row: {
          created_at: string;
          created_by: string | null;
          expires_at: string | null;
          id: string;
          key_hash: string;
          last_used_at: string | null;
          name: string;
          org_id: string;
          prefix: string;
          revoked_at: string | null;
          scopes: string[];
        };
        ComputedFields: never;
        Insert: {
          created_at?: string;
          created_by?: string | null;
          expires_at?: string | null;
          id?: string;
          key_hash: string;
          last_used_at?: string | null;
          name: string;
          org_id: string;
          prefix: string;
          revoked_at?: string | null;
          scopes: string[];
        };
        Update: {
          created_at?: string;
          created_by?: string | null;
          expires_at?: string | null;
          id?: string;
          key_hash?: string;
          last_used_at?: string | null;
          name?: string;
          org_id?: string;
          prefix?: string;
          revoked_at?: string | null;
          scopes?: string[];
        };
        Relationships: [
          {
            foreignKeyName: "api_keys_org_id_fkey";
            columns: ["org_id"];
            isOneToOne: false;
            referencedRelation: "organizations";
            referencedColumns: ["id"];
          },
        ];
      };
      audit_log: {
        Row: {
          action: string;
          actor_id: string | null;
          created_at: string;
          entity_id: string | null;
          entity_type: string;
          id: string;
          ip: string | null;
          org_id: string;
          self_approved: boolean;
          seq: number;
          summary: NonNullable<Json>;
        };
        ComputedFields: never;
        Insert: {
          action: string;
          actor_id?: string | null;
          created_at?: string;
          entity_id?: string | null;
          entity_type: string;
          id?: string;
          ip?: string | null;
          org_id: string;
          self_approved?: boolean;
          seq?: never;
          summary?: NonNullable<Json>;
        };
        Update: {
          action?: string;
          actor_id?: string | null;
          created_at?: string;
          entity_id?: string | null;
          entity_type?: string;
          id?: string;
          ip?: string | null;
          org_id?: string;
          self_approved?: boolean;
          seq?: never;
          summary?: NonNullable<Json>;
        };
        Relationships: [];
      };
      comments: {
        Row: {
          author_id: string;
          body: string;
          created_at: string;
          edited_at: string | null;
          id: string;
          key_id: string;
          locale: string | null;
          mentions: string[];
          org_id: string;
          parent_id: string | null;
        };
        ComputedFields: never;
        Insert: {
          author_id?: string;
          body: string;
          created_at?: string;
          edited_at?: string | null;
          id?: string;
          key_id: string;
          locale?: string | null;
          mentions?: string[];
          org_id: string;
          parent_id?: string | null;
        };
        Update: {
          author_id?: string;
          body?: string;
          created_at?: string;
          edited_at?: string | null;
          id?: string;
          key_id?: string;
          locale?: string | null;
          mentions?: string[];
          org_id?: string;
          parent_id?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "comments_key_id_fkey";
            columns: ["key_id"];
            isOneToOne: false;
            referencedRelation: "keys";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "comments_org_id_fkey";
            columns: ["org_id"];
            isOneToOne: false;
            referencedRelation: "organizations";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "comments_parent_id_fkey";
            columns: ["parent_id"];
            isOneToOne: false;
            referencedRelation: "comments";
            referencedColumns: ["id"];
          },
        ];
      };
      distributions: {
        Row: {
          created_at: string;
          created_by: string | null;
          environment: string;
          id: string;
          include_unapproved: boolean;
          last_used_at: string | null;
          name: string;
          org_id: string;
          prefix: string;
          project_id: string;
          revoked_at: string | null;
          token_hash: string;
        };
        ComputedFields: never;
        Insert: {
          created_at?: string;
          created_by?: string | null;
          environment: string;
          id?: string;
          include_unapproved?: boolean;
          last_used_at?: string | null;
          name: string;
          org_id: string;
          prefix: string;
          project_id: string;
          revoked_at?: string | null;
          token_hash: string;
        };
        Update: {
          created_at?: string;
          created_by?: string | null;
          environment?: string;
          id?: string;
          include_unapproved?: boolean;
          last_used_at?: string | null;
          name?: string;
          org_id?: string;
          prefix?: string;
          project_id?: string;
          revoked_at?: string | null;
          token_hash?: string;
        };
        Relationships: [
          {
            foreignKeyName: "distributions_environment_fk";
            columns: ["org_id", "environment"];
            isOneToOne: false;
            referencedRelation: "environments";
            referencedColumns: ["org_id", "key"];
          },
          {
            foreignKeyName: "distributions_org_id_fkey";
            columns: ["org_id"];
            isOneToOne: false;
            referencedRelation: "organizations";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "distributions_project_id_fkey";
            columns: ["project_id"];
            isOneToOne: false;
            referencedRelation: "projects";
            referencedColumns: ["id"];
          },
        ];
      };
      environments: {
        Row: {
          created_at: string;
          id: string;
          is_default: boolean;
          key: string;
          name: string;
          org_id: string;
          position: number;
        };
        ComputedFields: never;
        Insert: {
          created_at?: string;
          id?: string;
          is_default?: boolean;
          key: string;
          name: string;
          org_id: string;
          position: number;
        };
        Update: {
          created_at?: string;
          id?: string;
          is_default?: boolean;
          key?: string;
          name?: string;
          org_id?: string;
          position?: number;
        };
        Relationships: [
          {
            foreignKeyName: "environments_org_id_fkey";
            columns: ["org_id"];
            isOneToOne: false;
            referencedRelation: "organizations";
            referencedColumns: ["id"];
          },
        ];
      };
      glossary_term_translations: {
        Row: {
          locale: string;
          org_id: string;
          term_id: string;
          translation: string;
        };
        ComputedFields: never;
        Insert: {
          locale: string;
          org_id: string;
          term_id: string;
          translation: string;
        };
        Update: {
          locale?: string;
          org_id?: string;
          term_id?: string;
          translation?: string;
        };
        Relationships: [
          {
            foreignKeyName: "glossary_term_translations_org_id_fkey";
            columns: ["org_id"];
            isOneToOne: false;
            referencedRelation: "organizations";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "glossary_term_translations_term_id_fkey";
            columns: ["term_id"];
            isOneToOne: false;
            referencedRelation: "glossary_terms";
            referencedColumns: ["id"];
          },
        ];
      };
      glossary_terms: {
        Row: {
          created_at: string;
          created_by: string | null;
          do_not_translate: boolean;
          id: string;
          notes: string;
          org_id: string;
          part_of_speech: string;
          project_id: string | null;
          term: string;
          updated_at: string;
        };
        ComputedFields: never;
        Insert: {
          created_at?: string;
          created_by?: string | null;
          do_not_translate?: boolean;
          id?: string;
          notes?: string;
          org_id: string;
          part_of_speech?: string;
          project_id?: string | null;
          term: string;
          updated_at?: string;
        };
        Update: {
          created_at?: string;
          created_by?: string | null;
          do_not_translate?: boolean;
          id?: string;
          notes?: string;
          org_id?: string;
          part_of_speech?: string;
          project_id?: string | null;
          term?: string;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "glossary_terms_org_id_fkey";
            columns: ["org_id"];
            isOneToOne: false;
            referencedRelation: "organizations";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "glossary_terms_project_id_fkey";
            columns: ["project_id"];
            isOneToOne: false;
            referencedRelation: "projects";
            referencedColumns: ["id"];
          },
        ];
      };
      invitations: {
        Row: {
          accepted_at: string | null;
          accepted_by: string | null;
          created_at: string;
          email: string;
          expires_at: string;
          id: string;
          invited_by: string;
          org_id: string;
          role: Database["public"]["Enums"]["org_role"];
          status: Database["public"]["Enums"]["invitation_status"];
          token_hash: string;
        };
        ComputedFields: never;
        Insert: {
          accepted_at?: string | null;
          accepted_by?: string | null;
          created_at?: string;
          email: string;
          expires_at: string;
          id?: string;
          invited_by: string;
          org_id: string;
          role: Database["public"]["Enums"]["org_role"];
          status?: Database["public"]["Enums"]["invitation_status"];
          token_hash: string;
        };
        Update: {
          accepted_at?: string | null;
          accepted_by?: string | null;
          created_at?: string;
          email?: string;
          expires_at?: string;
          id?: string;
          invited_by?: string;
          org_id?: string;
          role?: Database["public"]["Enums"]["org_role"];
          status?: Database["public"]["Enums"]["invitation_status"];
          token_hash?: string;
        };
        Relationships: [
          {
            foreignKeyName: "invitations_org_id_fkey";
            columns: ["org_id"];
            isOneToOne: false;
            referencedRelation: "organizations";
            referencedColumns: ["id"];
          },
        ];
      };
      job_leases: {
        Row: {
          name: string;
          until: string;
        };
        ComputedFields: never;
        Insert: {
          name: string;
          until: string;
        };
        Update: {
          name?: string;
          until?: string;
        };
        Relationships: [];
      };
      jobs: {
        Row: {
          attempts: number;
          created_at: string;
          created_by: string | null;
          cursor: Json | null;
          error: string | null;
          finished_at: string | null;
          id: string;
          kind: string;
          org_id: string;
          payload: NonNullable<Json>;
          project_id: string | null;
          result: Json | null;
          run_after: string;
          started_at: string | null;
          status: string;
        };
        ComputedFields: never;
        Insert: {
          attempts?: number;
          created_at?: string;
          created_by?: string | null;
          cursor?: Json | null;
          error?: string | null;
          finished_at?: string | null;
          id?: string;
          kind: string;
          org_id: string;
          payload?: NonNullable<Json>;
          project_id?: string | null;
          result?: Json | null;
          run_after?: string;
          started_at?: string | null;
          status?: string;
        };
        Update: {
          attempts?: number;
          created_at?: string;
          created_by?: string | null;
          cursor?: Json | null;
          error?: string | null;
          finished_at?: string | null;
          id?: string;
          kind?: string;
          org_id?: string;
          payload?: NonNullable<Json>;
          project_id?: string | null;
          result?: Json | null;
          run_after?: string;
          started_at?: string | null;
          status?: string;
        };
        Relationships: [
          {
            foreignKeyName: "jobs_org_id_fkey";
            columns: ["org_id"];
            isOneToOne: false;
            referencedRelation: "organizations";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "jobs_project_id_fkey";
            columns: ["project_id"];
            isOneToOne: false;
            referencedRelation: "projects";
            referencedColumns: ["id"];
          },
        ];
      };
      key_assets: {
        Row: {
          content_type: string;
          created_at: string;
          created_by: string | null;
          id: string;
          key_id: string;
          org_id: string;
          path: string;
          project_id: string;
          size_bytes: number;
        };
        ComputedFields: never;
        Insert: {
          content_type: string;
          created_at?: string;
          created_by?: string | null;
          id?: string;
          key_id: string;
          org_id: string;
          path: string;
          project_id: string;
          size_bytes: number;
        };
        Update: {
          content_type?: string;
          created_at?: string;
          created_by?: string | null;
          id?: string;
          key_id?: string;
          org_id?: string;
          path?: string;
          project_id?: string;
          size_bytes?: number;
        };
        Relationships: [
          {
            foreignKeyName: "key_assets_key_id_fkey";
            columns: ["key_id"];
            isOneToOne: false;
            referencedRelation: "keys";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "key_assets_org_id_fkey";
            columns: ["org_id"];
            isOneToOne: false;
            referencedRelation: "organizations";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "key_assets_project_id_fkey";
            columns: ["project_id"];
            isOneToOne: false;
            referencedRelation: "projects";
            referencedColumns: ["id"];
          },
        ];
      };
      key_issue_links: {
        Row: {
          created_at: string;
          created_by: string | null;
          id: string;
          key_id: string;
          org_id: string;
          project_id: string;
          title: string;
          url: string;
        };
        ComputedFields: never;
        Insert: {
          created_at?: string;
          created_by?: string | null;
          id?: string;
          key_id: string;
          org_id: string;
          project_id: string;
          title?: string;
          url: string;
        };
        Update: {
          created_at?: string;
          created_by?: string | null;
          id?: string;
          key_id?: string;
          org_id?: string;
          project_id?: string;
          title?: string;
          url?: string;
        };
        Relationships: [
          {
            foreignKeyName: "key_issue_links_key_id_fkey";
            columns: ["key_id"];
            isOneToOne: false;
            referencedRelation: "keys";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "key_issue_links_org_id_fkey";
            columns: ["org_id"];
            isOneToOne: false;
            referencedRelation: "organizations";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "key_issue_links_project_id_fkey";
            columns: ["project_id"];
            isOneToOne: false;
            referencedRelation: "projects";
            referencedColumns: ["id"];
          },
        ];
      };
      key_questions: {
        Row: {
          answer: string | null;
          answered_at: string | null;
          answered_by: string | null;
          answered_by_key: string | null;
          created_at: string;
          id: string;
          key_id: string;
          options: string[];
          org_id: string;
          project_id: string;
          question: string;
          source_text: string;
          status: string;
        };
        ComputedFields: never;
        Insert: {
          answer?: string | null;
          answered_at?: string | null;
          answered_by?: string | null;
          answered_by_key?: string | null;
          created_at?: string;
          id?: string;
          key_id: string;
          options?: string[];
          org_id: string;
          project_id: string;
          question?: string;
          source_text: string;
          status?: string;
        };
        Update: {
          answer?: string | null;
          answered_at?: string | null;
          answered_by?: string | null;
          answered_by_key?: string | null;
          created_at?: string;
          id?: string;
          key_id?: string;
          options?: string[];
          org_id?: string;
          project_id?: string;
          question?: string;
          source_text?: string;
          status?: string;
        };
        Relationships: [
          {
            foreignKeyName: "key_questions_key_id_fkey";
            columns: ["key_id"];
            isOneToOne: false;
            referencedRelation: "keys";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "key_questions_org_id_fkey";
            columns: ["org_id"];
            isOneToOne: false;
            referencedRelation: "organizations";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "key_questions_project_id_fkey";
            columns: ["project_id"];
            isOneToOne: false;
            referencedRelation: "projects";
            referencedColumns: ["id"];
          },
        ];
      };
      keys: {
        Row: {
          context: string;
          created_at: string;
          created_by: string | null;
          environment: string;
          id: string;
          max_length: number | null;
          name: string;
          org_id: string;
          plural: boolean;
          project_id: string;
          source_text: string;
          tags: string[];
          updated_at: string;
          version: number;
        };
        ComputedFields: never;
        Insert: {
          context?: string;
          created_at?: string;
          created_by?: string | null;
          environment: string;
          id?: string;
          max_length?: number | null;
          name: string;
          org_id: string;
          plural?: boolean;
          project_id: string;
          source_text?: string;
          tags?: string[];
          updated_at?: string;
          version?: number;
        };
        Update: {
          context?: string;
          created_at?: string;
          created_by?: string | null;
          environment?: string;
          id?: string;
          max_length?: number | null;
          name?: string;
          org_id?: string;
          plural?: boolean;
          project_id?: string;
          source_text?: string;
          tags?: string[];
          updated_at?: string;
          version?: number;
        };
        Relationships: [
          {
            foreignKeyName: "keys_environment_fk";
            columns: ["org_id", "environment"];
            isOneToOne: false;
            referencedRelation: "environments";
            referencedColumns: ["org_id", "key"];
          },
          {
            foreignKeyName: "keys_org_id_fkey";
            columns: ["org_id"];
            isOneToOne: false;
            referencedRelation: "organizations";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "keys_project_id_fkey";
            columns: ["project_id"];
            isOneToOne: false;
            referencedRelation: "projects";
            referencedColumns: ["id"];
          },
        ];
      };
      language_assignments: {
        Row: {
          created_at: string;
          id: string;
          org_id: string;
          project_id: string;
          source_locale: string;
          target_locale: string;
          user_id: string;
        };
        ComputedFields: never;
        Insert: {
          created_at?: string;
          id?: string;
          org_id: string;
          project_id: string;
          source_locale: string;
          target_locale: string;
          user_id: string;
        };
        Update: {
          created_at?: string;
          id?: string;
          org_id?: string;
          project_id?: string;
          source_locale?: string;
          target_locale?: string;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "language_assignments_org_id_fkey";
            columns: ["org_id"];
            isOneToOne: false;
            referencedRelation: "organizations";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "language_assignments_project_id_fkey";
            columns: ["project_id"];
            isOneToOne: false;
            referencedRelation: "projects";
            referencedColumns: ["id"];
          },
        ];
      };
      mt_settings: {
        Row: {
          default_model: string;
          org_id: string;
          updated_at: string;
        };
        ComputedFields: never;
        Insert: {
          default_model?: string;
          org_id: string;
          updated_at?: string;
        };
        Update: {
          default_model?: string;
          org_id?: string;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "mt_settings_org_id_fkey";
            columns: ["org_id"];
            isOneToOne: true;
            referencedRelation: "organizations";
            referencedColumns: ["id"];
          },
        ];
      };
      notifications: {
        Row: {
          body: string;
          created_at: string;
          data: NonNullable<Json>;
          id: string;
          kind: string;
          link: string | null;
          org_id: string;
          read_at: string | null;
          title: string;
          user_id: string;
        };
        ComputedFields: never;
        Insert: {
          body?: string;
          created_at?: string;
          data?: NonNullable<Json>;
          id?: string;
          kind: string;
          link?: string | null;
          org_id: string;
          read_at?: string | null;
          title: string;
          user_id: string;
        };
        Update: {
          body?: string;
          created_at?: string;
          data?: NonNullable<Json>;
          id?: string;
          kind?: string;
          link?: string | null;
          org_id?: string;
          read_at?: string | null;
          title?: string;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "notifications_org_id_fkey";
            columns: ["org_id"];
            isOneToOne: false;
            referencedRelation: "organizations";
            referencedColumns: ["id"];
          },
        ];
      };
      onboarding_nudges: {
        Row: {
          created_at: string;
          id: string;
          kind: string;
          org_id: string;
          sent_by: string | null;
          sent_to: string;
        };
        ComputedFields: never;
        Insert: {
          created_at?: string;
          id?: string;
          kind: string;
          org_id: string;
          sent_by?: string | null;
          sent_to: string;
        };
        Update: {
          created_at?: string;
          id?: string;
          kind?: string;
          org_id?: string;
          sent_by?: string | null;
          sent_to?: string;
        };
        Relationships: [
          {
            foreignKeyName: "onboarding_nudges_org_id_fkey";
            columns: ["org_id"];
            isOneToOne: false;
            referencedRelation: "organizations";
            referencedColumns: ["id"];
          },
        ];
      };
      organization_members: {
        Row: {
          created_at: string;
          id: string;
          last_active_at: string | null;
          org_id: string;
          role: Database["public"]["Enums"]["org_role"];
          user_id: string;
        };
        ComputedFields: never;
        Insert: {
          created_at?: string;
          id?: string;
          last_active_at?: string | null;
          org_id: string;
          role?: Database["public"]["Enums"]["org_role"];
          user_id: string;
        };
        Update: {
          created_at?: string;
          id?: string;
          last_active_at?: string | null;
          org_id?: string;
          role?: Database["public"]["Enums"]["org_role"];
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "organization_members_org_id_fkey";
            columns: ["org_id"];
            isOneToOne: false;
            referencedRelation: "organizations";
            referencedColumns: ["id"];
          },
        ];
      };
      organizations: {
        Row: {
          ai_screenshots: boolean;
          created_at: string;
          created_by: string;
          id: string;
          name: string;
          plan: string;
          region: string;
          restrict_language_pairs: boolean;
          suspended_at: string | null;
          suspended_reason: string | null;
        };
        ComputedFields: never;
        Insert: {
          created_at?: string;
          created_by: string;
          id?: string;
          name: string;
          plan?: string;
          region?: string;
          ai_screenshots?: boolean;
          restrict_language_pairs?: boolean;
          suspended_at?: string | null;
          suspended_reason?: string | null;
        };
        Update: {
          created_at?: string;
          created_by?: string;
          id?: string;
          name?: string;
          plan?: string;
          region?: string;
          ai_screenshots?: boolean;
          restrict_language_pairs?: boolean;
          suspended_at?: string | null;
          suspended_reason?: string | null;
        };
        Relationships: [];
      };
      permissions: {
        Row: {
          description: string;
          key: string;
        };
        ComputedFields: never;
        Insert: {
          description: string;
          key: string;
        };
        Update: {
          description?: string;
          key?: string;
        };
        Relationships: [];
      };
      plan_limits: {
        Row: {
          members: number;
          mt_credits: number;
          plan: string;
          projects: number;
        };
        ComputedFields: never;
        Insert: {
          members: number;
          mt_credits: number;
          plan: string;
          projects: number;
        };
        Update: {
          members?: number;
          mt_credits?: number;
          plan?: string;
          projects?: number;
        };
        Relationships: [];
      };
      platform_admins: {
        Row: {
          created_at: string;
          granted_by: string | null;
          user_id: string;
        };
        ComputedFields: never;
        Insert: {
          created_at?: string;
          granted_by?: string | null;
          user_id: string;
        };
        Update: {
          created_at?: string;
          granted_by?: string | null;
          user_id?: string;
        };
        Relationships: [];
      };
      platform_audit_log: {
        Row: {
          action: string;
          actor_email: string | null;
          actor_id: string | null;
          created_at: string;
          id: string;
          seq: number;
          summary: NonNullable<Json>;
          target_id: string | null;
          target_type: string;
        };
        ComputedFields: never;
        Insert: {
          action: string;
          actor_email?: string | null;
          actor_id?: string | null;
          created_at?: string;
          id?: string;
          seq?: never;
          summary?: NonNullable<Json>;
          target_id?: string | null;
          target_type: string;
        };
        Update: {
          action?: string;
          actor_email?: string | null;
          actor_id?: string | null;
          created_at?: string;
          id?: string;
          seq?: never;
          summary?: NonNullable<Json>;
          target_id?: string | null;
          target_type?: string;
        };
        Relationships: [];
      };
      profiles: {
        Row: {
          created_at: string;
          display_name: string | null;
          id: string;
        };
        ComputedFields: never;
        Insert: {
          created_at?: string;
          display_name?: string | null;
          id: string;
        };
        Update: {
          created_at?: string;
          display_name?: string | null;
          id?: string;
        };
        Relationships: [];
      };
      project_ai_settings: {
        Row: {
          group_translate: boolean;
          audit_sample_percent: number;
          auto_approve_by_locale: Json;
          human_only: string[];
          alert_below: number;
          ask_first: boolean;
          auto_approve_min: number | null;
          auto_learn: boolean;
          auto_review: boolean;
          auto_translate: boolean;
          monthly_credit_budget: number | null;
          org_id: string;
          project_id: string;
          updated_at: string;
        };
        ComputedFields: never;
        Insert: {
          group_translate?: boolean;
          audit_sample_percent?: number;
          auto_approve_by_locale?: Json;
          human_only?: string[];
          alert_below?: number;
          ask_first?: boolean;
          auto_approve_min?: number | null;
          auto_learn?: boolean;
          auto_review?: boolean;
          auto_translate?: boolean;
          monthly_credit_budget?: number | null;
          org_id: string;
          project_id: string;
          updated_at?: string;
        };
        Update: {
          group_translate?: boolean;
          audit_sample_percent?: number;
          auto_approve_by_locale?: Json;
          human_only?: string[];
          alert_below?: number;
          ask_first?: boolean;
          auto_approve_min?: number | null;
          auto_learn?: boolean;
          auto_review?: boolean;
          auto_translate?: boolean;
          monthly_credit_budget?: number | null;
          org_id?: string;
          project_id?: string;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "project_ai_settings_org_id_fkey";
            columns: ["org_id"];
            isOneToOne: false;
            referencedRelation: "organizations";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "project_ai_settings_project_id_fkey";
            columns: ["project_id"];
            isOneToOne: true;
            referencedRelation: "projects";
            referencedColumns: ["id"];
          },
        ];
      };
      project_locales: {
        Row: {
          created_at: string;
          id: string;
          is_source: boolean;
          locale: string;
          name: string | null;
          org_id: string;
          project_id: string;
        };
        ComputedFields: never;
        Insert: {
          created_at?: string;
          id?: string;
          is_source?: boolean;
          locale: string;
          name?: string | null;
          org_id: string;
          project_id: string;
        };
        Update: {
          created_at?: string;
          id?: string;
          is_source?: boolean;
          locale?: string;
          name?: string | null;
          org_id?: string;
          project_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "project_locales_org_id_fkey";
            columns: ["org_id"];
            isOneToOne: false;
            referencedRelation: "organizations";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "project_locales_project_id_fkey";
            columns: ["project_id"];
            isOneToOne: false;
            referencedRelation: "projects";
            referencedColumns: ["id"];
          },
        ];
      };
      projects: {
        Row: {
          archived_at: string | null;
          created_at: string;
          created_by: string;
          description: string;
          format: string;
          id: string;
          name: string;
          org_id: string;
          repo: string;
          source_locale: string;
        };
        ComputedFields: never;
        Insert: {
          archived_at?: string | null;
          created_at?: string;
          created_by?: string;
          description?: string;
          format?: string;
          id?: string;
          name: string;
          org_id: string;
          repo?: string;
          source_locale?: string;
        };
        Update: {
          archived_at?: string | null;
          created_at?: string;
          created_by?: string;
          description?: string;
          format?: string;
          id?: string;
          name?: string;
          org_id?: string;
          repo?: string;
          source_locale?: string;
        };
        Relationships: [
          {
            foreignKeyName: "projects_org_id_fkey";
            columns: ["org_id"];
            isOneToOne: false;
            referencedRelation: "organizations";
            referencedColumns: ["id"];
          },
        ];
      };
      provider_configs: {
        Row: {
          created_at: string;
          enabled: boolean;
          id: string;
          is_default: boolean;
          last_error: string | null;
          model: string;
          org_id: string;
          provider: string;
          secret_ciphertext: string | null;
          secret_last4: string | null;
          updated_at: string;
        };
        ComputedFields: never;
        Insert: {
          created_at?: string;
          enabled?: boolean;
          id?: string;
          is_default?: boolean;
          last_error?: string | null;
          model?: string;
          org_id: string;
          provider: string;
          secret_ciphertext?: string | null;
          secret_last4?: string | null;
          updated_at?: string;
        };
        Update: {
          created_at?: string;
          enabled?: boolean;
          id?: string;
          is_default?: boolean;
          last_error?: string | null;
          model?: string;
          org_id?: string;
          provider?: string;
          secret_ciphertext?: string | null;
          secret_last4?: string | null;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "provider_configs_org_id_fkey";
            columns: ["org_id"];
            isOneToOne: false;
            referencedRelation: "organizations";
            referencedColumns: ["id"];
          },
        ];
      };
      provider_routes: {
        Row: {
          locale: string;
          org_id: string;
          provider: string;
        };
        ComputedFields: never;
        Insert: {
          locale: string;
          org_id: string;
          provider: string;
        };
        Update: {
          locale?: string;
          org_id?: string;
          provider?: string;
        };
        Relationships: [
          {
            foreignKeyName: "provider_routes_org_id_fkey";
            columns: ["org_id"];
            isOneToOne: false;
            referencedRelation: "organizations";
            referencedColumns: ["id"];
          },
        ];
      };
      qa_rules: {
        Row: {
          created_at: string;
          enabled: boolean;
          id: string;
          kind: string;
          locale: string | null;
          name: string;
          org_id: string;
          pattern: string;
          project_id: string | null;
          severity: string;
        };
        ComputedFields: never;
        Insert: {
          created_at?: string;
          enabled?: boolean;
          id?: string;
          kind: string;
          locale?: string | null;
          name: string;
          org_id: string;
          pattern?: string;
          project_id?: string | null;
          severity?: string;
        };
        Update: {
          created_at?: string;
          enabled?: boolean;
          id?: string;
          kind?: string;
          locale?: string | null;
          name?: string;
          org_id?: string;
          pattern?: string;
          project_id?: string | null;
          severity?: string;
        };
        Relationships: [
          {
            foreignKeyName: "qa_rules_org_id_fkey";
            columns: ["org_id"];
            isOneToOne: false;
            referencedRelation: "organizations";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "qa_rules_project_id_fkey";
            columns: ["project_id"];
            isOneToOne: false;
            referencedRelation: "projects";
            referencedColumns: ["id"];
          },
        ];
      };
      rate_limits: {
        Row: {
          bucket: string;
          hits: number;
          window_start: string;
        };
        ComputedFields: never;
        Insert: {
          bucket: string;
          hits?: number;
          window_start?: string;
        };
        Update: {
          bucket?: string;
          hits?: number;
          window_start?: string;
        };
        Relationships: [];
      };
      repo_sync_configs: {
        Row: {
          auto_approval_pr: boolean;
          branch: string;
          direction: string;
          last_error: string | null;
          last_synced_at: string | null;
          org_id: string;
          path_pattern: string;
          project_id: string;
          provider: string;
          repo: string;
          status: string;
          token_ciphertext: string | null;
          updated_at: string;
        };
        ComputedFields: never;
        Insert: {
          auto_approval_pr?: boolean;
          branch?: string;
          direction?: string;
          last_error?: string | null;
          last_synced_at?: string | null;
          org_id: string;
          path_pattern: string;
          project_id: string;
          provider: string;
          repo: string;
          status?: string;
          token_ciphertext?: string | null;
          updated_at?: string;
        };
        Update: {
          auto_approval_pr?: boolean;
          branch?: string;
          direction?: string;
          last_error?: string | null;
          last_synced_at?: string | null;
          org_id?: string;
          path_pattern?: string;
          project_id?: string;
          provider?: string;
          repo?: string;
          status?: string;
          token_ciphertext?: string | null;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "repo_sync_configs_org_id_fkey";
            columns: ["org_id"];
            isOneToOne: false;
            referencedRelation: "organizations";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "repo_sync_configs_project_id_fkey";
            columns: ["project_id"];
            isOneToOne: true;
            referencedRelation: "projects";
            referencedColumns: ["id"];
          },
        ];
      };
      role_permissions: {
        Row: {
          allowed: boolean;
          org_id: string;
          permission: string;
          role: Database["public"]["Enums"]["org_role"];
        };
        ComputedFields: never;
        Insert: {
          allowed?: boolean;
          org_id: string;
          permission: string;
          role: Database["public"]["Enums"]["org_role"];
        };
        Update: {
          allowed?: boolean;
          org_id?: string;
          permission?: string;
          role?: Database["public"]["Enums"]["org_role"];
        };
        Relationships: [
          {
            foreignKeyName: "role_permissions_org_id_fkey";
            columns: ["org_id"];
            isOneToOne: false;
            referencedRelation: "organizations";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "role_permissions_permission_fkey";
            columns: ["permission"];
            isOneToOne: false;
            referencedRelation: "permissions";
            referencedColumns: ["key"];
          },
        ];
      };
      saved_views: {
        Row: {
          created_at: string;
          filters: NonNullable<Json>;
          id: string;
          name: string;
          org_id: string;
          shared: boolean;
          user_id: string;
        };
        ComputedFields: never;
        Insert: {
          created_at?: string;
          filters: NonNullable<Json>;
          id?: string;
          name: string;
          org_id: string;
          shared?: boolean;
          user_id?: string;
        };
        Update: {
          created_at?: string;
          filters?: NonNullable<Json>;
          id?: string;
          name?: string;
          org_id?: string;
          shared?: boolean;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "saved_views_org_id_fkey";
            columns: ["org_id"];
            isOneToOne: false;
            referencedRelation: "organizations";
            referencedColumns: ["id"];
          },
        ];
      };
      sso_connections: {
        Row: {
          client_id: string | null;
          client_secret_ciphertext: string | null;
          created_at: string;
          created_by: string | null;
          default_role: Database["public"]["Enums"]["org_role"];
          domains: string[];
          enabled: boolean;
          id: string;
          issuer: string | null;
          metadata_url: string | null;
          org_id: string;
          protocol: string;
          require_sso: boolean;
        };
        ComputedFields: never;
        Insert: {
          client_id?: string | null;
          client_secret_ciphertext?: string | null;
          created_at?: string;
          created_by?: string | null;
          default_role?: Database["public"]["Enums"]["org_role"];
          domains: string[];
          enabled?: boolean;
          id?: string;
          issuer?: string | null;
          metadata_url?: string | null;
          org_id: string;
          protocol: string;
          require_sso?: boolean;
        };
        Update: {
          client_id?: string | null;
          client_secret_ciphertext?: string | null;
          created_at?: string;
          created_by?: string | null;
          default_role?: Database["public"]["Enums"]["org_role"];
          domains?: string[];
          enabled?: boolean;
          id?: string;
          issuer?: string | null;
          metadata_url?: string | null;
          org_id?: string;
          protocol?: string;
          require_sso?: boolean;
        };
        Relationships: [
          {
            foreignKeyName: "sso_connections_org_id_fkey";
            columns: ["org_id"];
            isOneToOne: true;
            referencedRelation: "organizations";
            referencedColumns: ["id"];
          },
        ];
      };
      style_guides: {
        Row: {
          id: string;
          instructions: string;
          locale: string | null;
          org_id: string;
          project_id: string;
          updated_at: string;
        };
        ComputedFields: never;
        Insert: {
          id?: string;
          instructions: string;
          locale?: string | null;
          org_id: string;
          project_id: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          instructions?: string;
          locale?: string | null;
          org_id?: string;
          project_id?: string;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "style_guides_org_id_fkey";
            columns: ["org_id"];
            isOneToOne: false;
            referencedRelation: "organizations";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "style_guides_project_id_fkey";
            columns: ["project_id"];
            isOneToOne: false;
            referencedRelation: "projects";
            referencedColumns: ["id"];
          },
        ];
      };
      style_suggestions: {
        Row: {
          based_on: number;
          created_at: string;
          id: string;
          locale: string;
          org_id: string;
          project_id: string;
          resolved_at: string | null;
          resolved_by: string | null;
          rules: string;
          status: string;
        };
        ComputedFields: never;
        Insert: {
          based_on?: number;
          created_at?: string;
          id?: string;
          locale: string;
          org_id: string;
          project_id: string;
          resolved_at?: string | null;
          resolved_by?: string | null;
          rules?: string;
          status?: string;
        };
        Update: {
          based_on?: number;
          created_at?: string;
          id?: string;
          locale?: string;
          org_id?: string;
          project_id?: string;
          resolved_at?: string | null;
          resolved_by?: string | null;
          rules?: string;
          status?: string;
        };
        Relationships: [
          {
            foreignKeyName: "style_suggestions_org_id_fkey";
            columns: ["org_id"];
            isOneToOne: false;
            referencedRelation: "organizations";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "style_suggestions_project_id_fkey";
            columns: ["project_id"];
            isOneToOne: false;
            referencedRelation: "projects";
            referencedColumns: ["id"];
          },
        ];
      };
      suggestion_votes: {
        Row: {
          org_id: string;
          suggestion_id: string;
          user_id: string;
          vote: number;
        };
        ComputedFields: never;
        Insert: {
          org_id: string;
          suggestion_id: string;
          user_id: string;
          vote: number;
        };
        Update: {
          org_id?: string;
          suggestion_id?: string;
          user_id?: string;
          vote?: number;
        };
        Relationships: [
          {
            foreignKeyName: "suggestion_votes_org_id_fkey";
            columns: ["org_id"];
            isOneToOne: false;
            referencedRelation: "organizations";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "suggestion_votes_suggestion_id_fkey";
            columns: ["suggestion_id"];
            isOneToOne: false;
            referencedRelation: "suggestions";
            referencedColumns: ["id"];
          },
        ];
      };
      suggestions: {
        Row: {
          agent_note: string | null;
          api_key_id: string | null;
          author_id: string;
          created_at: string;
          id: string;
          key_id: string;
          locale: string;
          org_id: string;
          project_id: string;
          resolved_at: string | null;
          resolved_by: string | null;
          status: string;
          value: string;
        };
        ComputedFields: never;
        Insert: {
          agent_note?: string | null;
          api_key_id?: string | null;
          author_id: string;
          created_at?: string;
          id?: string;
          key_id: string;
          locale: string;
          org_id: string;
          project_id: string;
          resolved_at?: string | null;
          resolved_by?: string | null;
          status?: string;
          value: string;
        };
        Update: {
          agent_note?: string | null;
          api_key_id?: string | null;
          author_id?: string;
          created_at?: string;
          id?: string;
          key_id?: string;
          locale?: string;
          org_id?: string;
          project_id?: string;
          resolved_at?: string | null;
          resolved_by?: string | null;
          status?: string;
          value?: string;
        };
        Relationships: [
          {
            foreignKeyName: "suggestions_api_key_id_fkey";
            columns: ["api_key_id"];
            isOneToOne: false;
            referencedRelation: "api_keys";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "suggestions_key_id_fkey";
            columns: ["key_id"];
            isOneToOne: false;
            referencedRelation: "keys";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "suggestions_org_id_fkey";
            columns: ["org_id"];
            isOneToOne: false;
            referencedRelation: "organizations";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "suggestions_project_id_fkey";
            columns: ["project_id"];
            isOneToOne: false;
            referencedRelation: "projects";
            referencedColumns: ["id"];
          },
        ];
      };
      task_assignees: {
        Row: {
          org_id: string;
          task_id: string;
          user_id: string;
        };
        ComputedFields: never;
        Insert: {
          org_id: string;
          task_id: string;
          user_id: string;
        };
        Update: {
          org_id?: string;
          task_id?: string;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "task_assignees_org_id_fkey";
            columns: ["org_id"];
            isOneToOne: false;
            referencedRelation: "organizations";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "task_assignees_task_id_fkey";
            columns: ["task_id"];
            isOneToOne: false;
            referencedRelation: "tasks";
            referencedColumns: ["id"];
          },
        ];
      };
      task_items: {
        Row: {
          org_id: string;
          task_id: string;
          translation_id: string;
        };
        ComputedFields: never;
        Insert: {
          org_id: string;
          task_id: string;
          translation_id: string;
        };
        Update: {
          org_id?: string;
          task_id?: string;
          translation_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "task_items_org_id_fkey";
            columns: ["org_id"];
            isOneToOne: false;
            referencedRelation: "organizations";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "task_items_task_id_fkey";
            columns: ["task_id"];
            isOneToOne: false;
            referencedRelation: "tasks";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "task_items_translation_id_fkey";
            columns: ["translation_id"];
            isOneToOne: false;
            referencedRelation: "translations";
            referencedColumns: ["id"];
          },
        ];
      };
      tasks: {
        Row: {
          closed_at: string | null;
          created_at: string;
          created_by: string | null;
          description: string;
          due_date: string | null;
          environment: string;
          id: string;
          kind: string;
          locale: string;
          org_id: string;
          project_id: string;
          status: string;
          title: string;
        };
        ComputedFields: never;
        Insert: {
          closed_at?: string | null;
          created_at?: string;
          created_by?: string | null;
          description?: string;
          due_date?: string | null;
          environment: string;
          id?: string;
          kind: string;
          locale: string;
          org_id: string;
          project_id: string;
          status?: string;
          title: string;
        };
        Update: {
          closed_at?: string | null;
          created_at?: string;
          created_by?: string | null;
          description?: string;
          due_date?: string | null;
          environment?: string;
          id?: string;
          kind?: string;
          locale?: string;
          org_id?: string;
          project_id?: string;
          status?: string;
          title?: string;
        };
        Relationships: [
          {
            foreignKeyName: "tasks_environment_fk";
            columns: ["org_id", "environment"];
            isOneToOne: false;
            referencedRelation: "environments";
            referencedColumns: ["org_id", "key"];
          },
          {
            foreignKeyName: "tasks_org_id_fkey";
            columns: ["org_id"];
            isOneToOne: false;
            referencedRelation: "organizations";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "tasks_project_id_fkey";
            columns: ["project_id"];
            isOneToOne: false;
            referencedRelation: "projects";
            referencedColumns: ["id"];
          },
        ];
      };
      translation_history: {
        Row: {
          actor_id: string | null;
          created_at: string;
          id: string;
          key_id: string;
          locale: string;
          new_status: Database["public"]["Enums"]["translation_status"];
          new_value: string;
          org_id: string;
          prev_status: Database["public"]["Enums"]["translation_status"];
          prev_value: string;
          self_approved: boolean;
          seq: number;
          source: string;
          translation_id: string;
        };
        ComputedFields: never;
        Insert: {
          actor_id?: string | null;
          created_at?: string;
          id?: string;
          key_id: string;
          locale: string;
          new_status: Database["public"]["Enums"]["translation_status"];
          new_value: string;
          org_id: string;
          prev_status: Database["public"]["Enums"]["translation_status"];
          prev_value: string;
          self_approved?: boolean;
          seq?: never;
          source?: string;
          translation_id: string;
        };
        Update: {
          actor_id?: string | null;
          created_at?: string;
          id?: string;
          key_id?: string;
          locale?: string;
          new_status?: Database["public"]["Enums"]["translation_status"];
          new_value?: string;
          org_id?: string;
          prev_status?: Database["public"]["Enums"]["translation_status"];
          prev_value?: string;
          self_approved?: boolean;
          seq?: never;
          source?: string;
          translation_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "translation_history_org_id_fkey";
            columns: ["org_id"];
            isOneToOne: false;
            referencedRelation: "organizations";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "translation_history_translation_id_fkey";
            columns: ["translation_id"];
            isOneToOne: false;
            referencedRelation: "translations";
            referencedColumns: ["id"];
          },
        ];
      };
      translation_memory: {
        Row: {
          context: string;
          created_at: string;
          created_by: string | null;
          id: string;
          key_id: string | null;
          org_id: string;
          project_id: string | null;
          source_locale: string;
          source_text: string;
          target_locale: string;
          target_text: string;
          updated_at: string;
        };
        ComputedFields: never;
        Insert: {
          context?: string;
          created_at?: string;
          created_by?: string | null;
          id?: string;
          key_id?: string | null;
          org_id: string;
          project_id?: string | null;
          source_locale: string;
          source_text: string;
          target_locale: string;
          target_text: string;
          updated_at?: string;
        };
        Update: {
          context?: string;
          created_at?: string;
          created_by?: string | null;
          id?: string;
          key_id?: string | null;
          org_id?: string;
          project_id?: string | null;
          source_locale?: string;
          source_text?: string;
          target_locale?: string;
          target_text?: string;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "translation_memory_org_id_fkey";
            columns: ["org_id"];
            isOneToOne: false;
            referencedRelation: "organizations";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "translation_memory_project_id_fkey";
            columns: ["project_id"];
            isOneToOne: false;
            referencedRelation: "projects";
            referencedColumns: ["id"];
          },
        ];
      };
      translation_reviews: {
        Row: {
          accuracy: number;
          auto_approved: boolean;
          created_at: string;
          fluency: number;
          issues: NonNullable<Json>;
          key_id: string;
          locale: string;
          model: string;
          org_id: string;
          project_id: string;
          score: number;
          summary: string;
          terminology: number;
          tone: number;
          translation_id: string;
          value: string;
        };
        ComputedFields: never;
        Insert: {
          accuracy: number;
          auto_approved?: boolean;
          created_at?: string;
          fluency: number;
          issues?: NonNullable<Json>;
          key_id: string;
          locale: string;
          model?: string;
          org_id: string;
          project_id: string;
          score: number;
          summary?: string;
          terminology: number;
          tone: number;
          translation_id: string;
          value: string;
        };
        Update: {
          accuracy?: number;
          auto_approved?: boolean;
          created_at?: string;
          fluency?: number;
          issues?: NonNullable<Json>;
          key_id?: string;
          locale?: string;
          model?: string;
          org_id?: string;
          project_id?: string;
          score?: number;
          summary?: string;
          terminology?: number;
          tone?: number;
          translation_id?: string;
          value?: string;
        };
        Relationships: [
          {
            foreignKeyName: "translation_reviews_org_id_fkey";
            columns: ["org_id"];
            isOneToOne: false;
            referencedRelation: "organizations";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "translation_reviews_project_id_fkey";
            columns: ["project_id"];
            isOneToOne: false;
            referencedRelation: "projects";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "translation_reviews_translation_id_fkey";
            columns: ["translation_id"];
            isOneToOne: true;
            referencedRelation: "translations";
            referencedColumns: ["id"];
          },
        ];
      };
      translations: {
        Row: {
          author_id: string | null;
          confidence: number | null;
          confidence_reasons: NonNullable<Json>;
          created_at: string;
          id: string;
          key_id: string;
          locale: string;
          low_confidence: boolean;
          org_id: string;
          outdated: boolean;
          project_id: string;
          reject_reason: string | null;
          reviewer_id: string | null;
          self_approved: boolean;
          status: Database["public"]["Enums"]["translation_status"];
          updated_at: string;
          value: string;
          version: number;
        };
        ComputedFields: never;
        Insert: {
          author_id?: string | null;
          confidence?: number | null;
          confidence_reasons?: NonNullable<Json>;
          created_at?: string;
          id?: string;
          key_id: string;
          locale: string;
          low_confidence?: boolean;
          org_id: string;
          outdated?: boolean;
          project_id: string;
          reject_reason?: string | null;
          reviewer_id?: string | null;
          self_approved?: boolean;
          status?: Database["public"]["Enums"]["translation_status"];
          updated_at?: string;
          value?: string;
          version?: number;
        };
        Update: {
          author_id?: string | null;
          confidence?: number | null;
          confidence_reasons?: NonNullable<Json>;
          created_at?: string;
          id?: string;
          key_id?: string;
          locale?: string;
          low_confidence?: boolean;
          org_id?: string;
          outdated?: boolean;
          project_id?: string;
          reject_reason?: string | null;
          reviewer_id?: string | null;
          self_approved?: boolean;
          status?: Database["public"]["Enums"]["translation_status"];
          updated_at?: string;
          value?: string;
          version?: number;
        };
        Relationships: [
          {
            foreignKeyName: "translations_key_id_fkey";
            columns: ["key_id"];
            isOneToOne: false;
            referencedRelation: "keys";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "translations_org_id_fkey";
            columns: ["org_id"];
            isOneToOne: false;
            referencedRelation: "organizations";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "translations_project_id_fkey";
            columns: ["project_id"];
            isOneToOne: false;
            referencedRelation: "projects";
            referencedColumns: ["id"];
          },
        ];
      };
      usage_events: {
        Row: {
          chars: number;
          created_at: string;
          credits: number;
          feature: string;
          id: string;
          kind: string;
          org_id: string;
          project_id: string | null;
          run_id: string | null;
        };
        ComputedFields: never;
        Insert: {
          chars: number;
          created_at?: string;
          credits: number;
          feature?: string;
          id?: string;
          kind?: string;
          org_id: string;
          project_id?: string | null;
          run_id?: string | null;
        };
        Update: {
          chars?: number;
          created_at?: string;
          credits?: number;
          feature?: string;
          id?: string;
          kind?: string;
          org_id?: string;
          project_id?: string | null;
          run_id?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "usage_events_org_id_fkey";
            columns: ["org_id"];
            isOneToOne: false;
            referencedRelation: "organizations";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "usage_events_project_id_fkey";
            columns: ["project_id"];
            isOneToOne: false;
            referencedRelation: "projects";
            referencedColumns: ["id"];
          },
        ];
      };
      webhook_deliveries: {
        Row: {
          attempts: number;
          created_at: string;
          delivered_at: string | null;
          event: string;
          id: string;
          last_error: string | null;
          locked_until: string | null;
          next_attempt_at: string;
          org_id: string;
          payload: NonNullable<Json>;
          response_status: number | null;
          status: string;
          webhook_id: string;
        };
        ComputedFields: never;
        Insert: {
          attempts?: number;
          created_at?: string;
          delivered_at?: string | null;
          event: string;
          id?: string;
          last_error?: string | null;
          locked_until?: string | null;
          next_attempt_at?: string;
          org_id: string;
          payload: NonNullable<Json>;
          response_status?: number | null;
          status?: string;
          webhook_id: string;
        };
        Update: {
          attempts?: number;
          created_at?: string;
          delivered_at?: string | null;
          event?: string;
          id?: string;
          last_error?: string | null;
          locked_until?: string | null;
          next_attempt_at?: string;
          org_id?: string;
          payload?: NonNullable<Json>;
          response_status?: number | null;
          status?: string;
          webhook_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "webhook_deliveries_org_id_fkey";
            columns: ["org_id"];
            isOneToOne: false;
            referencedRelation: "organizations";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "webhook_deliveries_webhook_id_fkey";
            columns: ["webhook_id"];
            isOneToOne: false;
            referencedRelation: "webhooks";
            referencedColumns: ["id"];
          },
        ];
      };
      webhooks: {
        Row: {
          created_at: string;
          created_by: string | null;
          enabled: boolean;
          events: string[];
          format: string;
          id: string;
          org_id: string;
          secret: string;
          url: string;
        };
        ComputedFields: never;
        Insert: {
          created_at?: string;
          created_by?: string | null;
          enabled?: boolean;
          events: string[];
          format?: string;
          id?: string;
          org_id: string;
          secret: string;
          url: string;
        };
        Update: {
          created_at?: string;
          created_by?: string | null;
          enabled?: boolean;
          events?: string[];
          format?: string;
          id?: string;
          org_id?: string;
          secret?: string;
          url?: string;
        };
        Relationships: [
          {
            foreignKeyName: "webhooks_org_id_fkey";
            columns: ["org_id"];
            isOneToOne: false;
            referencedRelation: "organizations";
            referencedColumns: ["id"];
          },
        ];
      };
      workflow_run_steps: {
        Row: {
          counts: NonNullable<Json>;
          error: string | null;
          finished_at: string | null;
          id: string;
          org_id: string;
          position: number;
          run_id: string;
          started_at: string | null;
          status: string;
          step_kind: string;
        };
        ComputedFields: never;
        Insert: {
          counts?: NonNullable<Json>;
          error?: string | null;
          finished_at?: string | null;
          id?: string;
          org_id: string;
          position: number;
          run_id: string;
          started_at?: string | null;
          status?: string;
          step_kind: string;
        };
        Update: {
          counts?: NonNullable<Json>;
          error?: string | null;
          finished_at?: string | null;
          id?: string;
          org_id?: string;
          position?: number;
          run_id?: string;
          started_at?: string | null;
          status?: string;
          step_kind?: string;
        };
        Relationships: [
          {
            foreignKeyName: "workflow_run_steps_org_id_fkey";
            columns: ["org_id"];
            isOneToOne: false;
            referencedRelation: "organizations";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "workflow_run_steps_run_id_fkey";
            columns: ["run_id"];
            isOneToOne: false;
            referencedRelation: "workflow_runs";
            referencedColumns: ["id"];
          },
        ];
      };
      workflow_runs: {
        Row: {
          counts: NonNullable<Json>;
          created_at: string;
          error: string | null;
          finished_at: string | null;
          id: string;
          org_id: string;
          project_id: string;
          retry_of: string | null;
          started_at: string | null;
          status: string;
          trigger: string;
          triggered_by: string | null;
          workflow_id: string;
        };
        ComputedFields: never;
        Insert: {
          counts?: NonNullable<Json>;
          created_at?: string;
          error?: string | null;
          finished_at?: string | null;
          id?: string;
          org_id: string;
          project_id: string;
          retry_of?: string | null;
          started_at?: string | null;
          status?: string;
          trigger: string;
          triggered_by?: string | null;
          workflow_id: string;
        };
        Update: {
          counts?: NonNullable<Json>;
          created_at?: string;
          error?: string | null;
          finished_at?: string | null;
          id?: string;
          org_id?: string;
          project_id?: string;
          retry_of?: string | null;
          started_at?: string | null;
          status?: string;
          trigger?: string;
          triggered_by?: string | null;
          workflow_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "workflow_runs_org_id_fkey";
            columns: ["org_id"];
            isOneToOne: false;
            referencedRelation: "organizations";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "workflow_runs_project_id_fkey";
            columns: ["project_id"];
            isOneToOne: false;
            referencedRelation: "projects";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "workflow_runs_retry_of_fkey";
            columns: ["retry_of"];
            isOneToOne: false;
            referencedRelation: "workflow_runs";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "workflow_runs_workflow_id_fkey";
            columns: ["workflow_id"];
            isOneToOne: false;
            referencedRelation: "workflows";
            referencedColumns: ["id"];
          },
        ];
      };
      workflow_steps: {
        Row: {
          config: NonNullable<Json>;
          enabled: boolean;
          id: string;
          kind: string;
          org_id: string;
          position: number;
          workflow_id: string;
        };
        ComputedFields: never;
        Insert: {
          config?: NonNullable<Json>;
          enabled?: boolean;
          id?: string;
          kind: string;
          org_id: string;
          position: number;
          workflow_id: string;
        };
        Update: {
          config?: NonNullable<Json>;
          enabled?: boolean;
          id?: string;
          kind?: string;
          org_id?: string;
          position?: number;
          workflow_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "workflow_steps_org_id_fkey";
            columns: ["org_id"];
            isOneToOne: false;
            referencedRelation: "organizations";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "workflow_steps_workflow_id_fkey";
            columns: ["workflow_id"];
            isOneToOne: false;
            referencedRelation: "workflows";
            referencedColumns: ["id"];
          },
        ];
      };
      workflow_triggers: {
        Row: {
          config: NonNullable<Json>;
          created_at: string;
          enabled: boolean;
          id: string;
          kind: string;
          last_run_at: string | null;
          org_id: string;
          secret_ciphertext: string | null;
          workflow_id: string;
        };
        ComputedFields: never;
        Insert: {
          config?: NonNullable<Json>;
          created_at?: string;
          enabled?: boolean;
          id?: string;
          kind: string;
          last_run_at?: string | null;
          org_id: string;
          secret_ciphertext?: string | null;
          workflow_id: string;
        };
        Update: {
          config?: NonNullable<Json>;
          created_at?: string;
          enabled?: boolean;
          id?: string;
          kind?: string;
          last_run_at?: string | null;
          org_id?: string;
          secret_ciphertext?: string | null;
          workflow_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "workflow_triggers_org_id_fkey";
            columns: ["org_id"];
            isOneToOne: false;
            referencedRelation: "organizations";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "workflow_triggers_workflow_id_fkey";
            columns: ["workflow_id"];
            isOneToOne: false;
            referencedRelation: "workflows";
            referencedColumns: ["id"];
          },
        ];
      };
      workflows: {
        Row: {
          created_at: string;
          enabled: boolean;
          id: string;
          name: string;
          org_id: string;
          project_id: string;
        };
        ComputedFields: never;
        Insert: {
          created_at?: string;
          enabled?: boolean;
          id?: string;
          name: string;
          org_id: string;
          project_id: string;
        };
        Update: {
          created_at?: string;
          enabled?: boolean;
          id?: string;
          name?: string;
          org_id?: string;
          project_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "workflows_org_id_fkey";
            columns: ["org_id"];
            isOneToOne: false;
            referencedRelation: "organizations";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "workflows_project_id_fkey";
            columns: ["project_id"];
            isOneToOne: false;
            referencedRelation: "projects";
            referencedColumns: ["id"];
          },
        ];
      };
    };
    Views: {
      [_ in never]: never;
    };
    Functions: {
      _key_question_apply: {
        Args: { _answer: string; _api_key: string; _id: string; _user: string };
        Returns: Json;
      };
      accept_invitation: { Args: { _token: string }; Returns: string };
      accept_suggestion: {
        Args: { _id: string };
        Returns: {
          author_id: string | null;
          confidence: number | null;
          confidence_reasons: NonNullable<Json>;
          created_at: string;
          id: string;
          key_id: string;
          locale: string;
          low_confidence: boolean;
          org_id: string;
          outdated: boolean;
          project_id: string;
          reject_reason: string | null;
          reviewer_id: string | null;
          self_approved: boolean;
          status: Database["public"]["Enums"]["translation_status"];
          updated_at: string;
          value: string;
          version: number;
        };
        SetofOptions: {
          from: "*";
          to: "translations";
          isOneToOne: true;
          isSetofReturn: false;
        };
      };
      account_delete: { Args: { _user: string }; Returns: undefined };
      account_export: { Args: { _user: string }; Returns: Json };
      activity_feed: {
        Args: { _before?: string; _limit?: number; _org: string; _project?: string };
        Returns: Json;
      };
      add_project_locale: {
        Args: { _locale: string; _name?: string; _project: string };
        Returns: undefined;
      };
      add_suggestion: {
        Args: { _key: string; _locale: string; _value: string };
        Returns: {
          agent_note: string | null;
          api_key_id: string | null;
          author_id: string;
          created_at: string;
          id: string;
          key_id: string;
          locale: string;
          org_id: string;
          project_id: string;
          resolved_at: string | null;
          resolved_by: string | null;
          status: string;
          value: string;
        };
        SetofOptions: {
          from: "*";
          to: "suggestions";
          isOneToOne: true;
          isSetofReturn: false;
        };
      };
      admin_audit: { Args: { _limit?: number; _offset?: number }; Returns: Json };
      admin_delete_org: {
        Args: { _actor: string; _confirm: string; _org: string };
        Returns: undefined;
      };
      admin_delete_user: {
        Args: { _actor: string; _confirm: string; _user: string };
        Returns: undefined;
      };
      admin_disable_user: {
        Args: { _actor: string; _reason: string; _user: string };
        Returns: undefined;
      };
      admin_enable_user: { Args: { _actor: string; _user: string }; Returns: undefined };
      admin_is_platform_admin: { Args: { _user: string }; Returns: boolean };
      admin_issues: { Args: Record<PropertyKey, never>; Returns: Json };
      admin_list_tenants: {
        Args: { _limit?: number; _offset?: number; _plan?: string; _q?: string; _status?: string };
        Returns: Json;
      };
      admin_list_users: {
        Args: { _limit?: number; _offset?: number; _q?: string; _status?: string };
        Returns: Json;
      };
      admin_onboarding: { Args: Record<PropertyKey, never>; Returns: Json };
      admin_onboarding_steps: { Args: { _org: string }; Returns: Json };
      admin_org_summary: { Args: { _org: string }; Returns: Json };
      admin_overview: { Args: Record<PropertyKey, never>; Returns: Json };
      admin_record_nudge: {
        Args: { _actor: string; _kind: string; _org: string; _sent_to: string };
        Returns: undefined;
      };
      admin_remove_member: {
        Args: { _actor: string; _org: string; _user: string };
        Returns: undefined;
      };
      admin_reset_mfa: { Args: { _actor: string; _user: string }; Returns: undefined };
      admin_resolve_issue: {
        Args: { _action: string; _actor: string; _id: string; _type: string };
        Returns: undefined;
      };
      admin_revoke_sessions: { Args: { _actor: string; _user: string }; Returns: undefined };
      admin_set_member: {
        Args: {
          _actor: string;
          _email: string;
          _org: string;
          _role: Database["public"]["Enums"]["org_role"];
        };
        Returns: undefined;
      };
      admin_set_plan: { Args: { _actor: string; _org: string; _plan: string }; Returns: undefined };
      admin_set_plan_limits: {
        Args: { _actor: string; _members: number; _mt: number; _plan: string; _projects: number };
        Returns: undefined;
      };
      admin_suspend_org: {
        Args: { _actor: string; _org: string; _reason: string };
        Returns: undefined;
      };
      admin_tenant_detail: { Args: { _org: string }; Returns: Json };
      admin_unsuspend_org: { Args: { _actor: string; _org: string }; Returns: undefined };
      admin_user_detail: { Args: { _user: string }; Returns: Json };
      admin_user_row: { Args: { _user: string }; Returns: Json };
      advance_run_step: {
        Args: { _counts: Json; _error: string; _position: number; _run: string; _status: string };
        Returns: undefined;
      };
      ai_autopilot_work: { Args: { _per_project?: number; _projects?: number }; Returns: Json };
      ai_batch_note: {
        Args: { _batch: string; _kind: string; _translation: string };
        Returns: boolean;
      };
      ai_batch_open: {
        Args: {
          _actor: string;
          _label?: string;
          _org: string;
          _project: string;
          _run_key?: string;
          _source: string;
        };
        Returns: string;
      };
      ai_batch_undo: { Args: { _batch: string }; Returns: Json };
      ai_batches_list: { Args: { _limit?: number; _org: string; _project: string }; Returns: Json };
      ai_calibration: { Args: { _org: string; _project?: string }; Returns: Json };
      ai_confidence_overview: { Args: { _org: string; _project: string }; Returns: Json };
      ai_correction_examples: {
        Args: { _limit?: number; _locale: string; _project: string };
        Returns: Json;
      };
      ai_corrections_stats: { Args: { _org: string; _project: string }; Returns: Json };
      ai_digest_defer: { Args: { _org: string }; Returns: undefined };
      ai_digest_send: { Args: { _org: string; _summary: string }; Returns: undefined };
      ai_digest_work: { Args: { _orgs?: number }; Returns: Json };
      ai_embed_fail: { Args: { _count?: boolean; _ids: string[] }; Returns: undefined };
      ai_embed_store: { Args: { _items: Json }; Returns: number };
      ai_embed_work: {
        Args: { _limit?: number };
        Returns: {
          id: string;
          org_id: string;
          source_text: string;
        }[];
      };
      ai_feedback_examples: {
        Args: { _limit?: number; _locale: string; _project: string };
        Returns: Json;
      };
      ai_locale_edit_rate: { Args: { _locale: string; _project: string }; Returns: Json };
      ai_note_failure: {
        Args: { _error: string; _kind: string; _translation: string; _value: string };
        Returns: undefined;
      };
      ai_project_over_budget: { Args: { _needed: number; _project: string }; Returns: boolean };
      ai_project_stats: { Args: { _env?: string; _project: string }; Returns: Json };
      ai_qa_findings: {
        Args: { _translation: string };
        Returns: {
          message: string;
          rule: string;
          severity: string;
        }[];
      };
      ai_review_queue: {
        Args: {
          _env?: string;
          _limit?: number;
          _locale?: string;
          _offset?: number;
          _org: string;
          _outdated?: boolean;
          _project?: string;
        };
        Returns: Json;
      };
      ai_similar_corrections: {
        Args: {
          _limit?: number;
          _locale: string;
          _project: string;
          _query: number[];
          _text: string;
        };
        Returns: {
          ai_value: string;
          final_value: string;
          score: number;
          source_text: string;
        }[];
      };
      ai_screenshot_assets: {
        Args: { _org: string; _project: string; _keys: string[]; _environment: string | null };
        Returns: { key_id: string; path: string; content_type: string; size_bytes: number }[];
      };
      ai_style_resolve: { Args: { _action: string; _id: string }; Returns: Json };
      ai_style_store: {
        Args: {
          _based_on: number;
          _failed?: boolean;
          _locale: string;
          _project: string;
          _rules: string;
        };
        Returns: string;
      };
      ai_style_suggestions_list: { Args: { _org: string; _project: string }; Returns: Json };
      ai_style_work: { Args: { _limit?: number; _min?: number }; Returns: Json };
      ai_tm_matches: {
        Args: {
          _limit?: number;
          _org: string;
          _source_locale: string;
          _target_locale: string;
          _text: string;
        };
        Returns: {
          score: number;
          source_text: string;
          target_text: string;
        }[];
      };
      ai_usage_breakdown: { Args: { _org: string }; Returns: Json };
      archive_project: { Args: { _id: string }; Returns: undefined };
      assert_project_active: { Args: { _project: string }; Returns: undefined };
      assert_quota: {
        Args: { _needed: number; _org: string; _source: string };
        Returns: undefined;
      };
      authenticate_api_key: {
        Args: { _key: string };
        Returns: {
          key_id: string;
          org_id: string;
          scopes: string[];
        }[];
      };
      autopilot_accuracy: {
        Args: { _days?: number; _org: string; _project?: string };
        Returns: Json;
      };
      bulk_replace_translations: {
        Args: {
          _dry_run?: boolean;
          _env: string;
          _find: string;
          _include_approved?: boolean;
          _locale: string;
          _match_case?: boolean;
          _project: string;
          _replace: string;
          _whole_word?: boolean;
        };
        Returns: Json;
      };
      bulk_review_translations: {
        Args: { _decision: string; _ids: string[]; _reason?: string; _versions?: number[] };
        Returns: {
          error: string;
          id: string;
          ok: boolean;
        }[];
      };
      bulk_submit_translations: {
        Args: { _ids: string[] };
        Returns: {
          error: string;
          id: string;
          ok: boolean;
        }[];
      };
      can_edit_locale: {
        Args: { _org: string; _project: string; _target: string; _user: string };
        Returns: boolean;
      };
      change_member_role: {
        Args: { _org: string; _role: Database["public"]["Enums"]["org_role"]; _user: string };
        Returns: undefined;
      };
      claim_jobs: {
        Args: { _kind: string; _limit?: number };
        Returns: {
          attempts: number;
          created_at: string;
          created_by: string | null;
          cursor: Json | null;
          error: string | null;
          finished_at: string | null;
          id: string;
          kind: string;
          org_id: string;
          payload: NonNullable<Json>;
          project_id: string | null;
          result: Json | null;
          run_after: string;
          started_at: string | null;
          status: string;
        }[];
        SetofOptions: {
          from: "*";
          to: "jobs";
          isOneToOne: false;
          isSetofReturn: true;
        };
      };
      claim_webhook_deliveries: {
        Args: { _limit?: number };
        Returns: {
          attempts: number;
          created_at: string;
          delivered_at: string | null;
          event: string;
          id: string;
          last_error: string | null;
          locked_until: string | null;
          next_attempt_at: string;
          org_id: string;
          payload: NonNullable<Json>;
          response_status: number | null;
          status: string;
          webhook_id: string;
        }[];
        SetofOptions: {
          from: "*";
          to: "webhook_deliveries";
          isOneToOne: false;
          isSetofReturn: true;
        };
      };
      clear_translation_memory: { Args: { _org: string }; Returns: number };
      complete_webhook_delivery: {
        Args: { _error: string; _http: number; _id: string };
        Returns: undefined;
      };
      cosine_similarity: { Args: { _a: number[]; _b: number[] }; Returns: number };
      create_api_key: {
        Args: { _expires_in_days?: number; _name: string; _org: string; _scopes: string[] };
        Returns: Json;
      };
      create_distribution: {
        Args: { _env: string; _include_unapproved?: boolean; _name: string; _project: string };
        Returns: Json;
      };
      create_environment: { Args: { _key: string; _name: string; _org: string }; Returns: string };
      create_invitation: {
        Args: { _email: string; _org: string; _role: Database["public"]["Enums"]["org_role"] };
        Returns: Json;
      };
      create_organization: { Args: { _name: string; _region?: string }; Returns: string };
      create_project: {
        Args: {
          _format: string;
          _name: string;
          _org: string;
          _repo: string;
          _source: string;
          _targets: string[];
        };
        Returns: string;
      };
      create_run: {
        Args: { _by: string; _retry_of: string; _trigger: string; _workflow: string };
        Returns: string;
      };
      create_task: {
        Args: {
          _assignees: string[];
          _description: string;
          _due: string;
          _env: string;
          _key_ids?: string[];
          _kind: string;
          _locale: string;
          _project: string;
          _title: string;
        };
        Returns: string;
      };
      create_webhook: {
        Args: { _events: string[]; _format?: string; _org: string; _url: string };
        Returns: Json;
      };
      credits_used: { Args: { _org: string }; Returns: number };
      ai_run_preview: {
        Args: {
          _env: string;
          _limit?: number;
          _locales?: string[];
          _project: string;
          _with_note?: boolean;
        };
        Returns: Json;
      };
      dashboard_attention: {
        Args: { _env?: string; _org: string; _project?: string };
        Returns: {
          locale: string;
          low_confidence: number;
          mine: boolean;
          missing: number;
          missing_words: number;
          outdated: number;
          outdated_offline: number;
          project_id: string;
          project_name: string;
          rejected: number;
          review: number;
        }[];
      };
      dashboard_activity: {
        Args: { _env?: string; _limit?: number; _org: string; _project?: string };
        Returns: {
          action: string;
          actor_id: string;
          actor_name: string;
          at: string;
          detail: string;
          project_id: string;
          target: string;
        }[];
      };
      dashboard_completion: {
        Args: { _env?: string; _org: string; _project?: string };
        Returns: {
          approved: number;
          locale: string;
          pct: number;
          total: number;
        }[];
      };
      dashboard_kpis: {
        Args: { _env?: string; _org: string; _project?: string };
        Returns: {
          completion_pct: number;
          pending_reviews: number;
          total_keys: number;
          total_words: number;
          untranslated_words: number;
        }[];
      };
      dashboard_throughput: {
        Args: { _env?: string; _org: string; _project?: string; _weeks?: number };
        Returns: {
          ai_words: number;
          human_words: number;
          week_start: string;
        }[];
      };
      default_environment: { Args: { _org: string }; Returns: string };
      default_role_permission: {
        Args: { _perm: string; _role: Database["public"]["Enums"]["org_role"] };
        Returns: boolean;
      };
      delete_environment: { Args: { _delete_content?: boolean; _id: string }; Returns: undefined };
      delete_organization: { Args: { _confirm: string; _org: string }; Returns: undefined };
      delete_project: { Args: { _confirm: string; _id: string }; Returns: undefined };
      diff_environments: { Args: { _from: string; _project: string; _to: string }; Returns: Json };
      distribution_by_token: {
        Args: { _token: string };
        Returns: {
          environment: string;
          id: string;
          include_unapproved: boolean;
          locales: string[];
          org_id: string;
          project_id: string;
          project_name: string;
          source_locale: string;
          version: string;
        }[];
      };
      enqueue_job: {
        Args: { _kind: string; _org: string; _payload?: Json; _project: string };
        Returns: string;
      };
      enqueue_webhook: {
        Args: { _event: string; _org: string; _payload: Json };
        Returns: undefined;
      };
      environment_usage: {
        Args: { _org: string };
        Returns: {
          distributions: number;
          key: string;
          strings: number;
          tasks: number;
        }[];
      };
      glossary_terms_for: {
        Args: { _locale: string; _project: string; _source: string };
        Returns: {
          do_not_translate: boolean;
          term: string;
          translation: string;
        }[];
      };
      has_org_role: {
        Args: { _org: string; _roles: Database["public"]["Enums"]["org_role"][]; _user: string };
        Returns: boolean;
      };
      has_permission: { Args: { _org: string; _perm: string; _user: string }; Returns: boolean };
      hash_token: { Args: { _token: string }; Returns: string };
      import_bundle: {
        Args: { _approve?: boolean; _bundle: Json; _env: string; _project: string };
        Returns: Json;
      };
      import_entries: {
        Args: {
          _entries: Json;
          _env: string;
          _locale: string;
          _project: string;
          _strategy?: string;
        };
        Returns: Json;
      };
      import_glossary_terms: {
        Args: { _org: string; _project: string; _rows: Json };
        Returns: Json;
      };
      import_tm_segments: {
        Args: { _org: string; _project: string; _segments: Json };
        Returns: Json;
      };
      is_org_member: { Args: { _org: string; _user: string }; Returns: boolean };
      is_public_https_url: { Args: { _url: string }; Returns: boolean };
      is_service_call: { Args: Record<PropertyKey, never>; Returns: boolean };
      is_system_change: { Args: Record<PropertyKey, never>; Returns: boolean };
      job_lease: { Args: { _name: string; _seconds: number }; Returns: boolean };
      job_lease_release: { Args: { _name: string }; Returns: undefined };
      jsonb_diff: { Args: { _a: Json; _b: Json }; Returns: Json };
      key_checked: { Args: { _key: string; _source: string }; Returns: boolean };
      key_question_answer: { Args: { _answer: string; _id: string }; Returns: Json };
      key_questions_list: {
        Args: { _limit?: number; _org: string; _project?: string };
        Returns: Json;
      };
      key_tags: {
        Args: { _env: string; _project: string };
        Returns: {
          tag: string;
        }[];
      };
      leave_organization: { Args: { _org: string }; Returns: undefined };
      link_key_issue: {
        Args: { _key: string; _title?: string; _url: string };
        Returns: {
          created_at: string;
          created_by: string | null;
          id: string;
          key_id: string;
          org_id: string;
          project_id: string;
          title: string;
          url: string;
        };
        SetofOptions: {
          from: "*";
          to: "key_issue_links";
          isOneToOne: true;
          isSetofReturn: false;
        };
      };
      list_keys: {
        Args: {
          _after_id?: string;
          _after_name?: string;
          _env: string;
          _limit?: number;
          _locale?: string;
          _outdated?: boolean;
          _project: string;
          _q?: string;
          _status?: Database["public"]["Enums"]["translation_status"];
          _tag?: string;
        };
        Returns: {
          context: string;
          key_id: string;
          max_length: number;
          name: string;
          plural: boolean;
          source_text: string;
          tags: string[];
          translations: Json;
          updated_at: string;
        }[];
      };
      list_members: {
        Args: { _org: string };
        Returns: {
          display_name: string;
          email: string;
          joined_at: string;
          last_active_at: string;
          role: Database["public"]["Enums"]["org_role"];
          user_id: string;
        }[];
      };
      list_suggestions: { Args: { _key: string; _locale: string }; Returns: Json };
      list_tasks: {
        Args: { _mine?: boolean; _org: string; _project?: string; _status?: string };
        Returns: {
          assignees: Json;
          created_at: string;
          done: number;
          due_date: string;
          id: string;
          kind: string;
          locale: string;
          project_id: string;
          project_name: string;
          status: string;
          title: string;
          total: number;
        }[];
      };
      list_webhook_deliveries: {
        Args: {
          _limit?: number;
          _offset?: number;
          _org: string;
          _status?: string;
          _webhook?: string;
        };
        Returns: Json;
      };
      mark_notifications_read: { Args: { _ids?: string[] }; Returns: undefined };
      merge_environments: {
        Args: { _from: string; _names?: string[]; _project: string; _to: string };
        Returns: Json;
      };
      merge_path_ok: { Args: { _from: string; _org: string; _to: string }; Returns: boolean };
      move_environment: { Args: { _id: string; _step: number }; Returns: undefined };
      my_org_ids: { Args: Record<PropertyKey, never>; Returns: string[] };
      new_token: { Args: Record<PropertyKey, never>; Returns: string };
      notify: {
        Args: {
          _body: string;
          _data: Json;
          _kind: string;
          _link: string;
          _org: string;
          _title: string;
          _user: string;
        };
        Returns: undefined;
      };
      password_signin_allowed: { Args: { _email: string }; Returns: boolean };
      period_start: { Args: Record<PropertyKey, never>; Returns: string };
      placeholder_signature: { Args: { _text: string }; Returns: string };
      placeholder_tokens: {
        Args: { _text: string };
        Returns: {
          n: number;
          token: string;
        }[];
      };
      platform_audit: {
        Args: { _action: string; _actor: string; _summary?: Json; _target: string; _type: string };
        Returns: undefined;
      };
      pre_translate_from_tm: {
        Args: {
          _env?: string;
          _limit?: number;
          _locales?: string[];
          _project: string;
          _threshold?: number;
        };
        Returns: Json;
      };
      preview_invitation: {
        Args: { _token: string };
        Returns: {
          email: string;
          expired: boolean;
          org_name: string;
          role: Database["public"]["Enums"]["org_role"];
          status: string;
        }[];
      };
      project_org: { Args: { _project: string }; Returns: string };
      project_stats: {
        Args: { _org: string };
        Returns: {
          key_count: number;
          locale_count: number;
          org_id: string;
          progress: number;
          project_id: string;
        }[];
      };
      promote_environment: {
        Args: { _from: string; _project: string; _to: string };
        Returns: Json;
      };
      purge_old_runs: { Args: { _days?: number }; Returns: number };
      qa_findings: {
        Args: { _translation: string };
        Returns: {
          message: string;
          rule: string;
          severity: string;
        }[];
      };
      rate_limit_hit: {
        Args: { _bucket: string; _limit: number; _window_seconds: number };
        Returns: {
          allowed: boolean;
          remaining: number;
          retry_after: number;
        }[];
      };
      record_ai_usage: {
        Args: { _chars: number; _feature: string; _org: string; _project: string };
        Returns: number;
      };
      record_mt_usage: {
        Args: { _chars: number; _org: string; _project: string; _run: string; _source: string };
        Returns: number;
      };
      redeliver_webhook: { Args: { _id: string }; Returns: string };
      reject_suggestion: { Args: { _id: string }; Returns: undefined };
      remove_member: { Args: { _org: string; _user: string }; Returns: undefined };
      remove_project_locale: { Args: { _locale: string; _project: string }; Returns: undefined };
      report_cost_estimate: {
        Args: {
          _env?: string;
          _org: string;
          _project?: string;
          _rate_review?: number;
          _rate_translate?: number;
        };
        Returns: Json;
      };
      report_summary: {
        Args: { _env?: string; _from?: string; _org: string; _project?: string; _to?: string };
        Returns: Json;
      };
      require_permission: { Args: { _org: string; _perm: string }; Returns: undefined };
      resend_invitation: { Args: { _id: string }; Returns: Json };
      resolve_provider: { Args: { _org: string }; Returns: Json };
      restore_project: { Args: { _id: string }; Returns: undefined };
      restore_revision: {
        Args: { _expected?: number; _history: string };
        Returns: {
          author_id: string | null;
          confidence: number | null;
          confidence_reasons: NonNullable<Json>;
          created_at: string;
          id: string;
          key_id: string;
          locale: string;
          low_confidence: boolean;
          org_id: string;
          outdated: boolean;
          project_id: string;
          reject_reason: string | null;
          reviewer_id: string | null;
          self_approved: boolean;
          status: Database["public"]["Enums"]["translation_status"];
          updated_at: string;
          value: string;
          version: number;
        };
        SetofOptions: {
          from: "*";
          to: "translations";
          isOneToOne: true;
          isSetofReturn: false;
        };
      };
      retry_workflow_run: { Args: { _run: string }; Returns: string };
      review_translation: {
        Args: { _decision: string; _expected?: number; _id: string; _reason?: string };
        Returns: {
          author_id: string | null;
          confidence: number | null;
          confidence_reasons: NonNullable<Json>;
          created_at: string;
          id: string;
          key_id: string;
          locale: string;
          low_confidence: boolean;
          org_id: string;
          outdated: boolean;
          project_id: string;
          reject_reason: string | null;
          reviewer_id: string | null;
          self_approved: boolean;
          status: Database["public"]["Enums"]["translation_status"];
          updated_at: string;
          value: string;
          version: number;
        };
        SetofOptions: {
          from: "*";
          to: "translations";
          isOneToOne: true;
          isSetofReturn: false;
        };
      };
      revoke_api_key: { Args: { _id: string }; Returns: undefined };
      revoke_distribution: { Args: { _id: string }; Returns: undefined };
      revoke_invitation: { Args: { _id: string }; Returns: undefined };
      rotate_api_key: { Args: { _grace_hours?: number; _id: string }; Returns: Json };
      run_maintenance: { Args: Record<PropertyKey, never>; Returns: Json };
      safe_uuid: { Args: { _t: string }; Returns: string };
      save_translation: {
        Args: {
          _expected?: number;
          _key: string;
          _locale: string;
          _submit?: boolean;
          _value: string;
        };
        Returns: {
          author_id: string | null;
          confidence: number | null;
          confidence_reasons: NonNullable<Json>;
          created_at: string;
          id: string;
          key_id: string;
          locale: string;
          low_confidence: boolean;
          org_id: string;
          outdated: boolean;
          project_id: string;
          reject_reason: string | null;
          reviewer_id: string | null;
          self_approved: boolean;
          status: Database["public"]["Enums"]["translation_status"];
          updated_at: string;
          value: string;
          version: number;
        };
        SetofOptions: {
          from: "*";
          to: "translations";
          isOneToOne: true;
          isSetofReturn: false;
        };
      };
      save_workflow_steps: { Args: { _steps: Json; _workflow: string }; Returns: undefined };
      search_workspace: {
        Args: { _org: string; _q: string };
        Returns: {
          id: string;
          project_id: string;
          subtitle: string;
          title: string;
          type: string;
        }[];
      };
      seed_default_workflow: { Args: { _project: string }; Returns: undefined };
      seed_org_permissions: { Args: { _org: string }; Returns: undefined };
      set_default_environment: { Args: { _id: string }; Returns: undefined };
      set_project_locale_name: {
        Args: { _locale: string; _name: string; _project: string };
        Returns: undefined;
      };
      set_task_status: { Args: { _status: string; _task: string }; Returns: undefined };
      sso_lookup: {
        Args: { _email: string };
        Returns: {
          connection_id: string;
          org_id: string;
          protocol: string;
          require_sso: boolean;
        }[];
      };
      sso_provision: { Args: { _user: string }; Returns: string };
      start_workflow_run: { Args: { _trigger?: string; _workflow: string }; Returns: string };
      status_counts: {
        Args: { _env: string; _locales?: string[]; _project: string };
        Returns: {
          n: number;
          status: Database["public"]["Enums"]["translation_status"];
        }[];
      };
      step_rank: { Args: { _kind: string }; Returns: number };
      strip_secrets: { Args: { _j: Json }; Returns: Json };
      system_add_suggestion: {
        Args: {
          _api_key: string;
          _key: string;
          _locale: string;
          _note?: string;
          _org: string;
          _value: string;
        };
        Returns: string;
      };
      system_auto_approve: { Args: { _min: number; _translation: string }; Returns: boolean };
      system_fill_translation: {
        Args: {
          _actor?: string;
          _key: string;
          _locale: string;
          _low_confidence?: boolean;
          _source: string;
          _status: Database["public"]["Enums"]["translation_status"];
          _value: string;
        };
        Returns: boolean;
      };
      system_key_check_store: {
        Args: { _key: string; _options?: string[]; _question?: string; _source: string };
        Returns: string;
      };
      system_key_question_answer: {
        Args: { _answer: string; _api_key: string; _id: string; _org: string };
        Returns: Json;
      };
      system_save_review: {
        Args: {
          _accuracy: number;
          _fluency: number;
          _issues: Json;
          _model: string;
          _score: number;
          _summary: string;
          _terminology: number;
          _tone: number;
          _translation: string;
          _value: string;
        };
        Returns: undefined;
      };
      system_set_confidence: {
        Args: { _confidence: number; _reasons: Json; _translation: string; _value: string };
        Returns: boolean;
      };
      system_set_translation: {
        Args: {
          _actor?: string;
          _key: string;
          _locale: string;
          _low_confidence?: boolean;
          _source: string;
          _status: Database["public"]["Enums"]["translation_status"];
          _value: string;
        };
        Returns: undefined;
      };
      task_detail: { Args: { _task: string }; Returns: Json };
      task_item_done: {
        Args: { _kind: string; _status: Database["public"]["Enums"]["translation_status"] };
        Returns: boolean;
      };
      tm_context: { Args: { _context: string }; Returns: string };
      tm_conflicts: { Args: { _limit?: number; _org: string }; Returns: Json };
      tm_delete: { Args: { _ids: string[] }; Returns: number };
      tm_lookup: {
        Args: {
          _limit?: number;
          _org: string;
          _source_locale: string;
          _target_locale: string;
          _text: string;
          _threshold?: number;
        };
        Returns: {
          id: string;
          project_id: string;
          score: number;
          source_text: string;
          target_text: string;
        }[];
      };
      tm_search: {
        Args: {
          _limit?: number;
          _offset?: number;
          _org: string;
          _q?: string;
          _source?: string;
          _target?: string;
        };
        Returns: Json;
      };
      tm_stats: {
        Args: { _org: string };
        Returns: {
          last_updated: string;
          locales: number;
          segments: number;
        }[];
      };
      tm_update: { Args: { _id: string; _target: string }; Returns: undefined };
      touch_last_active: { Args: { _org: string }; Returns: undefined };
      transfer_ownership: { Args: { _org: string; _to: string }; Returns: undefined };
      unlink_key_issue: { Args: { _id: string }; Returns: undefined };
      update_environment: {
        Args: { _id: string; _key: string; _name: string };
        Returns: undefined;
      };
      update_task: {
        Args: {
          _assignees: string[];
          _description: string;
          _due: string;
          _task: string;
          _title: string;
        };
        Returns: undefined;
      };
      usage_summary: {
        Args: { _org: string };
        Returns: {
          period_start: string;
          quota: number;
          used: number;
        }[];
      };
      vote_suggestion: { Args: { _id: string; _vote: number }; Returns: undefined };
      word_count: { Args: { _t: string }; Returns: number };
      write_audit: {
        Args: {
          _action: string;
          _entity_id: string;
          _entity_type: string;
          _org: string;
          _self_approved?: boolean;
          _summary?: Json;
        };
        Returns: undefined;
      };
    };
    Enums: {
      invitation_status: "pending" | "accepted" | "revoked" | "expired";
      org_role: "owner" | "admin" | "manager" | "translator" | "reviewer" | "viewer";
      translation_status: "untranslated" | "draft" | "ai" | "review" | "approved" | "rejected";
    };
    CompositeTypes: {
      [_ in never]: never;
    };
  };
};

type DatabaseWithoutInternals = Omit<Database, "__InternalSupabase">;

type DefaultSchema = DatabaseWithoutInternals[Extract<keyof Database, "public">];

export type Tables<
  DefaultSchemaTableNameOrOptions extends
    | keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
      DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])[TableName] extends {
      Row: infer R;
    }
    ? R
    : never
  : DefaultSchemaTableNameOrOptions extends keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    ? (DefaultSchema["Tables"] & DefaultSchema["Views"])[DefaultSchemaTableNameOrOptions] extends {
        Row: infer R;
      }
      ? R
      : never
    : never;

export type TablesInsert<
  DefaultSchemaTableNameOrOptions extends
    keyof DefaultSchema["Tables"] | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Insert: infer I;
    }
    ? I
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Insert: infer I;
      }
      ? I
      : never
    : never;

export type TablesUpdate<
  DefaultSchemaTableNameOrOptions extends
    keyof DefaultSchema["Tables"] | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Update: infer U;
    }
    ? U
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Update: infer U;
      }
      ? U
      : never
    : never;

export type Enums<
  DefaultSchemaEnumNameOrOptions extends
    keyof DefaultSchema["Enums"] | { schema: keyof DatabaseWithoutInternals },
  EnumName extends (DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
    : never) = never,
> = DefaultSchemaEnumNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"][EnumName]
  : DefaultSchemaEnumNameOrOptions extends keyof DefaultSchema["Enums"]
    ? DefaultSchema["Enums"][DefaultSchemaEnumNameOrOptions]
    : never;

export type CompositeTypes<
  PublicCompositeTypeNameOrOptions extends
    keyof DefaultSchema["CompositeTypes"] | { schema: keyof DatabaseWithoutInternals },
  CompositeTypeName extends (PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never) = never,
> = PublicCompositeTypeNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"]
    ? DefaultSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions]
    : never;

export const Constants = {
  public: {
    Enums: {
      invitation_status: ["pending", "accepted", "revoked", "expired"],
      org_role: ["owner", "admin", "manager", "translator", "reviewer", "viewer"],
      translation_status: ["untranslated", "draft", "ai", "review", "approved", "rejected"],
    },
  },
} as const;
