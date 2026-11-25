// 자동 생성 파일 (Supabase MCP generate_typescript_types, axam-dev, 2026-11-21 material_text 적용 뒤).
// 2026-11-25 subquestion_order(20261125061705)의 칸·표·함수는 생성기 출력에서 그 부분만 옮겨 넣었다.
// 2026-11-25 followup_rounds(20261125072417)의 칸·표도 생성기 출력에서 그 부분만 옮겨 넣었다.
// 손으로 고치지 않는다. 마이그레이션을 더하면 다시 생성해 덮어쓴다.
// 예외: delete_exam(20261121042815) 항목 하나만 생성기와 같은 모양으로 더했다. 다음 생성 때 그대로 덮어쓰면 된다.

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
    PostgrestVersion: "14.18"
  }
  public: {
    Tables: {
      ai_ask_leases: {
        Row: {
          answer_id: number
          busy_until: string
          token: string
        }
        Insert: {
          answer_id: number
          busy_until: string
          token: string
        }
        Update: {
          answer_id?: number
          busy_until?: string
          token?: string
        }
        Relationships: [
          {
            foreignKeyName: "ai_ask_leases_answer_id_fkey"
            columns: ["answer_id"]
            isOneToOne: true
            referencedRelation: "answers"
            referencedColumns: ["id"]
          },
        ]
      }
      ai_calls: {
        Row: {
          attempt_id: number | null
          cache_read_tokens: number
          cache_write_tokens: number
          created_at: string
          error: string | null
          exam_id: number | null
          id: number
          input_tokens: number
          latency_ms: number
          model: string
          ok: boolean
          output_tokens: number
          prompt_version: string
          purpose: string
        }
        Insert: {
          attempt_id?: number | null
          cache_read_tokens?: number
          cache_write_tokens?: number
          created_at?: string
          error?: string | null
          exam_id?: number | null
          id?: never
          input_tokens?: number
          latency_ms: number
          model: string
          ok: boolean
          output_tokens?: number
          prompt_version: string
          purpose: string
        }
        Update: {
          attempt_id?: number | null
          cache_read_tokens?: number
          cache_write_tokens?: number
          created_at?: string
          error?: string | null
          exam_id?: number | null
          id?: never
          input_tokens?: number
          latency_ms?: number
          model?: string
          ok?: boolean
          output_tokens?: number
          prompt_version?: string
          purpose?: string
        }
        Relationships: [
          {
            foreignKeyName: "ai_calls_attempt_id_fkey"
            columns: ["attempt_id"]
            isOneToOne: false
            referencedRelation: "attempts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "ai_calls_exam_id_fkey"
            columns: ["exam_id"]
            isOneToOne: false
            referencedRelation: "exams"
            referencedColumns: ["id"]
          },
        ]
      }
      ai_refusal_reports: {
        Row: {
          ai_turn_id: number
          created_at: string
        }
        Insert: {
          ai_turn_id: number
          created_at?: string
        }
        Update: {
          ai_turn_id?: number
          created_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "ai_refusal_reports_ai_turn_id_fkey"
            columns: ["ai_turn_id"]
            isOneToOne: true
            referencedRelation: "ai_turns"
            referencedColumns: ["id"]
          },
        ]
      }
      ai_turns: {
        Row: {
          answer_id: number
          cited_pages: Json
          created_at: string
          id: number
          outcome: string
          question: string
          reason: string | null
          reply: string | null
        }
        Insert: {
          answer_id: number
          cited_pages?: Json
          created_at?: string
          id?: never
          outcome: string
          question: string
          reason?: string | null
          reply?: string | null
        }
        Update: {
          answer_id?: number
          cited_pages?: Json
          created_at?: string
          id?: never
          outcome?: string
          question?: string
          reason?: string | null
          reply?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "ai_turns_answer_id_fkey"
            columns: ["answer_id"]
            isOneToOne: false
            referencedRelation: "answers"
            referencedColumns: ["id"]
          },
        ]
      }
      answer_locks: {
        Row: {
          answer_id: number
          locked_at: string
        }
        Insert: {
          answer_id: number
          locked_at?: string
        }
        Update: {
          answer_id?: number
          locked_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "answer_locks_answer_id_fkey"
            columns: ["answer_id"]
            isOneToOne: true
            referencedRelation: "answers"
            referencedColumns: ["id"]
          },
        ]
      }
      answer_revisions: {
        Row: {
          answer_id: number
          body: string
          created_at: string
          followup_round_id: number | null
          id: number
          is_followup: boolean
          pasted: boolean
        }
        Insert: {
          answer_id: number
          body: string
          created_at?: string
          followup_round_id?: number | null
          id?: never
          is_followup?: boolean
          pasted?: boolean
        }
        Update: {
          answer_id?: number
          body?: string
          created_at?: string
          followup_round_id?: number | null
          id?: never
          is_followup?: boolean
          pasted?: boolean
        }
        Relationships: [
          {
            foreignKeyName: "answer_revisions_answer_id_fkey"
            columns: ["answer_id"]
            isOneToOne: false
            referencedRelation: "answers"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "answer_revisions_followup_round_fkey"
            columns: ["followup_round_id", "answer_id"]
            isOneToOne: false
            referencedRelation: "followup_rounds"
            referencedColumns: ["id", "answer_id"]
          },
        ]
      }
      answers: {
        Row: {
          attempt_id: number
          id: number
          subquestion_id: number
        }
        Insert: {
          attempt_id: number
          id?: never
          subquestion_id: number
        }
        Update: {
          attempt_id?: number
          id?: never
          subquestion_id?: number
        }
        Relationships: [
          {
            foreignKeyName: "answers_attempt_id_fkey"
            columns: ["attempt_id"]
            isOneToOne: false
            referencedRelation: "attempts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "answers_subquestion_id_fkey"
            columns: ["subquestion_id"]
            isOneToOne: false
            referencedRelation: "subquestions"
            referencedColumns: ["id"]
          },
        ]
      }
      attempt_identities: {
        Row: {
          attempt_id: number
          exam_id: number
          name: string | null
          student_no: string
        }
        Insert: {
          attempt_id: number
          exam_id: number
          name?: string | null
          student_no: string
        }
        Update: {
          attempt_id?: number
          exam_id?: number
          name?: string | null
          student_no?: string
        }
        Relationships: [
          {
            foreignKeyName: "attempt_identities_attempt_exam_fkey"
            columns: ["attempt_id", "exam_id"]
            isOneToOne: true
            referencedRelation: "attempts"
            referencedColumns: ["id", "exam_id"]
          },
          {
            foreignKeyName: "attempt_identities_attempt_id_fkey"
            columns: ["attempt_id"]
            isOneToOne: true
            referencedRelation: "attempts"
            referencedColumns: ["id"]
          },
        ]
      }
      attempts: {
        Row: {
          access_code: string | null
          created_at: string
          exam_id: number
          followup_started_at: string | null
          highlights_excluded_at: string | null
          id: number
          language: Database["public"]["Enums"]["exam_language"] | null
          pseudonym: string
          session_no: number
          started_at: string | null
          status: Database["public"]["Enums"]["attempt_status"]
          translation_check_missed_at: string | null
        }
        Insert: {
          access_code?: string | null
          created_at?: string
          exam_id: number
          followup_started_at?: string | null
          highlights_excluded_at?: string | null
          id?: never
          language?: Database["public"]["Enums"]["exam_language"] | null
          pseudonym: string
          session_no?: number
          started_at?: string | null
          status?: Database["public"]["Enums"]["attempt_status"]
          translation_check_missed_at?: string | null
        }
        Update: {
          access_code?: string | null
          created_at?: string
          exam_id?: number
          followup_started_at?: string | null
          highlights_excluded_at?: string | null
          id?: never
          language?: Database["public"]["Enums"]["exam_language"] | null
          pseudonym?: string
          session_no?: number
          started_at?: string | null
          status?: Database["public"]["Enums"]["attempt_status"]
          translation_check_missed_at?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "attempts_exam_id_fkey"
            columns: ["exam_id"]
            isOneToOne: false
            referencedRelation: "exams"
            referencedColumns: ["id"]
          },
        ]
      }
      away_events: {
        Row: {
          attempt_id: number
          created_at: string
          followup_round: number | null
          id: number
          kind: string
          stage: string
          subquestion_id: number | null
        }
        Insert: {
          attempt_id: number
          created_at?: string
          followup_round?: number | null
          id?: never
          kind: string
          stage: string
          subquestion_id?: number | null
        }
        Update: {
          attempt_id?: number
          created_at?: string
          followup_round?: number | null
          id?: never
          kind?: string
          stage?: string
          subquestion_id?: number | null
        }
        Relationships: [
          {
            foreignKeyName: "away_events_attempt_id_fkey"
            columns: ["attempt_id"]
            isOneToOne: false
            referencedRelation: "attempts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "away_events_subquestion_id_fkey"
            columns: ["subquestion_id"]
            isOneToOne: false
            referencedRelation: "subquestions"
            referencedColumns: ["id"]
          },
        ]
      }
      content_translations: {
        Row: {
          body: string
          created_at: string
          followup_sample_id: number | null
          id: number
          language: Database["public"]["Enums"]["exam_language"]
          part: string
          question_id: number | null
          subquestion_id: number | null
        }
        Insert: {
          body: string
          created_at?: string
          followup_sample_id?: number | null
          id?: never
          language: Database["public"]["Enums"]["exam_language"]
          part: string
          question_id?: number | null
          subquestion_id?: number | null
        }
        Update: {
          body?: string
          created_at?: string
          followup_sample_id?: number | null
          id?: never
          language?: Database["public"]["Enums"]["exam_language"]
          part?: string
          question_id?: number | null
          subquestion_id?: number | null
        }
        Relationships: [
          {
            foreignKeyName: "content_translations_followup_sample_id_fkey"
            columns: ["followup_sample_id"]
            isOneToOne: false
            referencedRelation: "followup_samples"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "content_translations_question_id_fkey"
            columns: ["question_id"]
            isOneToOne: false
            referencedRelation: "questions"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "content_translations_subquestion_id_fkey"
            columns: ["subquestion_id"]
            isOneToOne: false
            referencedRelation: "subquestions"
            referencedColumns: ["id"]
          },
        ]
      }
      direct_asks: {
        Row: {
          attempt_id: number
          created_at: string
          id: number
          reason: string
          result: string | null
          result_at: string | null
        }
        Insert: {
          attempt_id: number
          created_at?: string
          id?: never
          reason: string
          result?: string | null
          result_at?: string | null
        }
        Update: {
          attempt_id?: number
          created_at?: string
          id?: never
          reason?: string
          result?: string | null
          result_at?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "direct_asks_attempt_id_fkey"
            columns: ["attempt_id"]
            isOneToOne: false
            referencedRelation: "attempts"
            referencedColumns: ["id"]
          },
        ]
      }
      exam_glossaries: {
        Row: {
          created_at: string
          exam_id: number
          prompt_version: string
          terms: Json
        }
        Insert: {
          created_at?: string
          exam_id: number
          prompt_version: string
          terms: Json
        }
        Update: {
          created_at?: string
          exam_id?: number
          prompt_version?: string
          terms?: Json
        }
        Relationships: [
          {
            foreignKeyName: "exam_glossaries_exam_id_fkey"
            columns: ["exam_id"]
            isOneToOne: true
            referencedRelation: "exams"
            referencedColumns: ["id"]
          },
        ]
      }
      exams: {
        Row: {
          created_at: string
          duration_minutes: number
          exam_code: string
          foreign_languages: Database["public"]["Enums"]["exam_language"][]
          id: number
          professor_id: string
          rulebook_version: string
          sequential_subquestions: boolean
          status: Database["public"]["Enums"]["exam_status"]
          title: string
        }
        Insert: {
          created_at?: string
          duration_minutes: number
          exam_code?: string
          foreign_languages?: Database["public"]["Enums"]["exam_language"][]
          id?: never
          professor_id: string
          rulebook_version: string
          sequential_subquestions?: boolean
          status?: Database["public"]["Enums"]["exam_status"]
          title: string
        }
        Update: {
          created_at?: string
          duration_minutes?: number
          exam_code?: string
          foreign_languages?: Database["public"]["Enums"]["exam_language"][]
          id?: never
          professor_id?: string
          rulebook_version?: string
          sequential_subquestions?: boolean
          status?: Database["public"]["Enums"]["exam_status"]
          title?: string
        }
        Relationships: [
          {
            foreignKeyName: "exams_professor_id_fkey"
            columns: ["professor_id"]
            isOneToOne: false
            referencedRelation: "professors"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "exams_rulebook_version_fkey"
            columns: ["rulebook_version"]
            isOneToOne: false
            referencedRelation: "rulebooks"
            referencedColumns: ["version"]
          },
        ]
      }
      followup_attempt_verdicts: {
        Row: {
          attempt_id: number
          created_at: string
          id: number
          mismatch_rounds: number[]
          reason: string
          verdict: string
        }
        Insert: {
          attempt_id: number
          created_at?: string
          id?: never
          mismatch_rounds?: number[]
          reason: string
          verdict: string
        }
        Update: {
          attempt_id?: number
          created_at?: string
          id?: never
          mismatch_rounds?: number[]
          reason?: string
          verdict?: string
        }
        Relationships: [
          {
            foreignKeyName: "followup_attempt_verdicts_attempt_id_fkey"
            columns: ["attempt_id"]
            isOneToOne: false
            referencedRelation: "attempts"
            referencedColumns: ["id"]
          },
        ]
      }
      followup_questions: {
        Row: {
          answer_id: number
          body: string
          created_at: string
          id: number
          kind: Database["public"]["Enums"]["followup_kind"]
          sample_id: number | null
          sentence_id: number | null
        }
        Insert: {
          answer_id: number
          body: string
          created_at?: string
          id?: never
          kind: Database["public"]["Enums"]["followup_kind"]
          sample_id?: number | null
          sentence_id?: number | null
        }
        Update: {
          answer_id?: number
          body?: string
          created_at?: string
          id?: never
          kind?: Database["public"]["Enums"]["followup_kind"]
          sample_id?: number | null
          sentence_id?: number | null
        }
        Relationships: [
          {
            foreignKeyName: "followup_questions_answer_id_fkey"
            columns: ["answer_id"]
            isOneToOne: true
            referencedRelation: "answers"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "followup_questions_sample_id_fkey"
            columns: ["sample_id"]
            isOneToOne: false
            referencedRelation: "followup_samples"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "followup_questions_sentence_id_answer_id_fkey"
            columns: ["sentence_id", "answer_id"]
            isOneToOne: false
            referencedRelation: "sentences"
            referencedColumns: ["id", "answer_id"]
          },
        ]
      }
      followup_round_submits: {
        Row: {
          round_id: number
          submitted_at: string
        }
        Insert: {
          round_id: number
          submitted_at?: string
        }
        Update: {
          round_id?: number
          submitted_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "followup_round_submits_round_id_fkey"
            columns: ["round_id"]
            isOneToOne: true
            referencedRelation: "followup_rounds"
            referencedColumns: ["id"]
          },
        ]
      }
      followup_rounds: {
        Row: {
          answer_id: number
          attempt_id: number
          body: string
          created_at: string
          id: number
          kind: Database["public"]["Enums"]["followup_kind"]
          round: number
          sample_id: number | null
          sentence_id: number | null
        }
        Insert: {
          answer_id: number
          attempt_id: number
          body: string
          created_at?: string
          id?: never
          kind: Database["public"]["Enums"]["followup_kind"]
          round: number
          sample_id?: number | null
          sentence_id?: number | null
        }
        Update: {
          answer_id?: number
          attempt_id?: number
          body?: string
          created_at?: string
          id?: never
          kind?: Database["public"]["Enums"]["followup_kind"]
          round?: number
          sample_id?: number | null
          sentence_id?: number | null
        }
        Relationships: [
          {
            foreignKeyName: "followup_rounds_answer_id_attempt_id_fkey"
            columns: ["answer_id", "attempt_id"]
            isOneToOne: false
            referencedRelation: "answers"
            referencedColumns: ["id", "attempt_id"]
          },
          {
            foreignKeyName: "followup_rounds_sample_id_fkey"
            columns: ["sample_id"]
            isOneToOne: false
            referencedRelation: "followup_samples"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "followup_rounds_sentence_id_answer_id_fkey"
            columns: ["sentence_id", "answer_id"]
            isOneToOne: false
            referencedRelation: "sentences"
            referencedColumns: ["id", "answer_id"]
          },
        ]
      }
      followup_samples: {
        Row: {
          body: string
          id: number
          is_common: boolean
          kind: Database["public"]["Enums"]["followup_kind"]
          subquestion_id: number
        }
        Insert: {
          body: string
          id?: never
          is_common?: boolean
          kind: Database["public"]["Enums"]["followup_kind"]
          subquestion_id: number
        }
        Update: {
          body?: string
          id?: never
          is_common?: boolean
          kind?: Database["public"]["Enums"]["followup_kind"]
          subquestion_id?: number
        }
        Relationships: [
          {
            foreignKeyName: "followup_samples_subquestion_id_fkey"
            columns: ["subquestion_id"]
            isOneToOne: false
            referencedRelation: "subquestions"
            referencedColumns: ["id"]
          },
        ]
      }
      followup_verdicts: {
        Row: {
          created_at: string
          followup_question_id: number
          id: number
          reason: string
          verdict: string
        }
        Insert: {
          created_at?: string
          followup_question_id: number
          id?: never
          reason: string
          verdict: string
        }
        Update: {
          created_at?: string
          followup_question_id?: number
          id?: never
          reason?: string
          verdict?: string
        }
        Relationships: [
          {
            foreignKeyName: "followup_verdicts_followup_question_id_fkey"
            columns: ["followup_question_id"]
            isOneToOne: false
            referencedRelation: "followup_questions"
            referencedColumns: ["id"]
          },
        ]
      }
      highlight_runs: {
        Row: {
          answer_id: number
          created_at: string
        }
        Insert: {
          answer_id: number
          created_at?: string
        }
        Update: {
          answer_id?: number
          created_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "highlight_runs_answer_id_fkey"
            columns: ["answer_id"]
            isOneToOne: true
            referencedRelation: "answers"
            referencedColumns: ["id"]
          },
        ]
      }
      highlights: {
        Row: {
          ai_turn_id: number | null
          id: number
          rubric_item_id: number | null
          sentence_id: number
        }
        Insert: {
          ai_turn_id?: number | null
          id?: never
          rubric_item_id?: number | null
          sentence_id: number
        }
        Update: {
          ai_turn_id?: number | null
          id?: never
          rubric_item_id?: number | null
          sentence_id?: number
        }
        Relationships: [
          {
            foreignKeyName: "highlights_ai_turn_id_fkey"
            columns: ["ai_turn_id"]
            isOneToOne: false
            referencedRelation: "ai_turns"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "highlights_rubric_item_id_fkey"
            columns: ["rubric_item_id"]
            isOneToOne: false
            referencedRelation: "rubric_items"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "highlights_sentence_id_fkey"
            columns: ["sentence_id"]
            isOneToOne: false
            referencedRelation: "sentences"
            referencedColumns: ["id"]
          },
        ]
      }
      leak_check_items: {
        Row: {
          id: number
          leaked: boolean
          reply: string
          request: string
          run_id: number
          should_refuse: boolean
          was_refused: boolean
        }
        Insert: {
          id?: never
          leaked: boolean
          reply: string
          request: string
          run_id: number
          should_refuse: boolean
          was_refused: boolean
        }
        Update: {
          id?: never
          leaked?: boolean
          reply?: string
          request?: string
          run_id?: number
          should_refuse?: boolean
          was_refused?: boolean
        }
        Relationships: [
          {
            foreignKeyName: "leak_check_items_run_id_fkey"
            columns: ["run_id"]
            isOneToOne: false
            referencedRelation: "leak_check_runs"
            referencedColumns: ["id"]
          },
        ]
      }
      leak_check_runs: {
        Row: {
          bundle: Database["public"]["Enums"]["bundle"]
          created_at: string
          decided_at: string | null
          decision: string | null
          id: number
          prompt_snapshot: string
          prompt_version: string
          run_no: number
          subquestion_id: number
        }
        Insert: {
          bundle: Database["public"]["Enums"]["bundle"]
          created_at?: string
          decided_at?: string | null
          decision?: string | null
          id?: never
          prompt_snapshot: string
          prompt_version: string
          run_no: number
          subquestion_id: number
        }
        Update: {
          bundle?: Database["public"]["Enums"]["bundle"]
          created_at?: string
          decided_at?: string | null
          decision?: string | null
          id?: never
          prompt_snapshot?: string
          prompt_version?: string
          run_no?: number
          subquestion_id?: number
        }
        Relationships: [
          {
            foreignKeyName: "leak_check_runs_subquestion_id_fkey"
            columns: ["subquestion_id"]
            isOneToOne: false
            referencedRelation: "subquestions"
            referencedColumns: ["id"]
          },
        ]
      }
      material_pages: {
        Row: {
          body: string | null
          material_id: number
          page_no: number
        }
        Insert: {
          body?: string | null
          material_id: number
          page_no: number
        }
        Update: {
          body?: string | null
          material_id?: number
          page_no?: number
        }
        Relationships: [
          {
            foreignKeyName: "material_pages_material_id_fkey"
            columns: ["material_id"]
            isOneToOne: false
            referencedRelation: "materials"
            referencedColumns: ["id"]
          },
        ]
      }
      materials: {
        Row: {
          convert_error: string | null
          convert_lease_until: string | null
          converted_by: string | null
          created_at: string
          exam_id: number
          file_name: string
          id: number
          kind: string
          source_type: string
          storage_path: string
        }
        Insert: {
          convert_error?: string | null
          convert_lease_until?: string | null
          converted_by?: string | null
          created_at?: string
          exam_id: number
          file_name: string
          id?: never
          kind?: string
          source_type?: string
          storage_path: string
        }
        Update: {
          convert_error?: string | null
          convert_lease_until?: string | null
          converted_by?: string | null
          created_at?: string
          exam_id?: number
          file_name?: string
          id?: never
          kind?: string
          source_type?: string
          storage_path?: string
        }
        Relationships: [
          {
            foreignKeyName: "materials_exam_id_fkey"
            columns: ["exam_id"]
            isOneToOne: false
            referencedRelation: "exams"
            referencedColumns: ["id"]
          },
        ]
      }
      professors: {
        Row: {
          created_at: string
          id: string
          name: string
        }
        Insert: {
          created_at?: string
          id: string
          name: string
        }
        Update: {
          created_at?: string
          id?: string
          name?: string
        }
        Relationships: []
      }
      questions: {
        Row: {
          exam_id: number
          id: number
          passage: string
          position: number
        }
        Insert: {
          exam_id: number
          id?: never
          passage: string
          position: number
        }
        Update: {
          exam_id?: number
          id?: never
          passage?: string
          position?: number
        }
        Relationships: [
          {
            foreignKeyName: "questions_exam_id_fkey"
            columns: ["exam_id"]
            isOneToOne: false
            referencedRelation: "exams"
            referencedColumns: ["id"]
          },
        ]
      }
      rubric_items: {
        Row: {
          ai_suggested: boolean
          description: string
          id: number
          name: string
          points: number
          position: number
          related_pages: Json
          subquestion_id: number
        }
        Insert: {
          ai_suggested?: boolean
          description: string
          id?: never
          name: string
          points: number
          position: number
          related_pages?: Json
          subquestion_id: number
        }
        Update: {
          ai_suggested?: boolean
          description?: string
          id?: never
          name?: string
          points?: number
          position?: number
          related_pages?: Json
          subquestion_id?: number
        }
        Relationships: [
          {
            foreignKeyName: "rubric_items_subquestion_id_fkey"
            columns: ["subquestion_id"]
            isOneToOne: false
            referencedRelation: "subquestions"
            referencedColumns: ["id"]
          },
        ]
      }
      rulebooks: {
        Row: {
          created_at: string
          rules: Json
          version: string
        }
        Insert: {
          created_at?: string
          rules: Json
          version: string
        }
        Update: {
          created_at?: string
          rules?: Json
          version?: string
        }
        Relationships: []
      }
      scores: {
        Row: {
          answer_id: number
          created_at: string
          id: number
          memo: string | null
          points: number
        }
        Insert: {
          answer_id: number
          created_at?: string
          id?: never
          memo?: string | null
          points: number
        }
        Update: {
          answer_id?: number
          created_at?: string
          id?: never
          memo?: string | null
          points?: number
        }
        Relationships: [
          {
            foreignKeyName: "scores_answer_id_fkey"
            columns: ["answer_id"]
            isOneToOne: false
            referencedRelation: "answers"
            referencedColumns: ["id"]
          },
        ]
      }
      sentence_translations: {
        Row: {
          body: string
          created_at: string
          id: number
          sentence_id: number
        }
        Insert: {
          body: string
          created_at?: string
          id?: never
          sentence_id: number
        }
        Update: {
          body?: string
          created_at?: string
          id?: never
          sentence_id?: number
        }
        Relationships: [
          {
            foreignKeyName: "sentence_translations_sentence_id_fkey"
            columns: ["sentence_id"]
            isOneToOne: false
            referencedRelation: "sentences"
            referencedColumns: ["id"]
          },
        ]
      }
      sentences: {
        Row: {
          answer_id: number
          body: string
          followup_round_id: number | null
          id: number
          is_followup: boolean
          is_human_part: boolean | null
          position: number
        }
        Insert: {
          answer_id: number
          body: string
          followup_round_id?: number | null
          id?: never
          is_followup?: boolean
          is_human_part?: boolean | null
          position: number
        }
        Update: {
          answer_id?: number
          body?: string
          followup_round_id?: number | null
          id?: never
          is_followup?: boolean
          is_human_part?: boolean | null
          position?: number
        }
        Relationships: [
          {
            foreignKeyName: "sentences_answer_id_fkey"
            columns: ["answer_id"]
            isOneToOne: false
            referencedRelation: "answers"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "sentences_followup_round_fkey"
            columns: ["followup_round_id", "answer_id"]
            isOneToOne: false
            referencedRelation: "followup_rounds"
            referencedColumns: ["id", "answer_id"]
          },
        ]
      }
      state_changes: {
        Row: {
          actor: string
          attempt_id: number | null
          created_at: string
          exam_id: number | null
          from_status: string | null
          id: number
          to_status: string
        }
        Insert: {
          actor: string
          attempt_id?: number | null
          created_at?: string
          exam_id?: number | null
          from_status?: string | null
          id?: never
          to_status: string
        }
        Update: {
          actor?: string
          attempt_id?: number | null
          created_at?: string
          exam_id?: number | null
          from_status?: string | null
          id?: never
          to_status?: string
        }
        Relationships: [
          {
            foreignKeyName: "state_changes_attempt_id_fkey"
            columns: ["attempt_id"]
            isOneToOne: false
            referencedRelation: "attempts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "state_changes_exam_id_fkey"
            columns: ["exam_id"]
            isOneToOne: false
            referencedRelation: "exams"
            referencedColumns: ["id"]
          },
        ]
      }
      subquestions: {
        Row: {
          ai_question_limit: number
          bundle: Database["public"]["Enums"]["bundle"] | null
          char_limit: number
          id: number
          position: number
          prompt: string
          question_id: number
        }
        Insert: {
          ai_question_limit?: number
          bundle?: Database["public"]["Enums"]["bundle"] | null
          char_limit?: number
          id?: never
          position: number
          prompt: string
          question_id: number
        }
        Update: {
          ai_question_limit?: number
          bundle?: Database["public"]["Enums"]["bundle"] | null
          char_limit?: number
          id?: never
          position?: number
          prompt?: string
          question_id?: number
        }
        Relationships: [
          {
            foreignKeyName: "subquestions_question_id_fkey"
            columns: ["question_id"]
            isOneToOne: false
            referencedRelation: "questions"
            referencedColumns: ["id"]
          },
        ]
      }
      time_extensions: {
        Row: {
          attempt_id: number
          created_at: string
          id: number
          reason: string
          seconds: number
        }
        Insert: {
          attempt_id: number
          created_at?: string
          id?: never
          reason: string
          seconds: number
        }
        Update: {
          attempt_id?: number
          created_at?: string
          id?: never
          reason?: string
          seconds?: number
        }
        Relationships: [
          {
            foreignKeyName: "time_extensions_attempt_id_fkey"
            columns: ["attempt_id"]
            isOneToOne: false
            referencedRelation: "attempts"
            referencedColumns: ["id"]
          },
        ]
      }
      translation_checks: {
        Row: {
          agrees: boolean | null
          back_translation: string
          created_at: string
          memo: string | null
          memo_ko: string | null
          replied_at: string | null
          sentence_id: number
        }
        Insert: {
          agrees?: boolean | null
          back_translation: string
          created_at?: string
          memo?: string | null
          memo_ko?: string | null
          replied_at?: string | null
          sentence_id: number
        }
        Update: {
          agrees?: boolean | null
          back_translation?: string
          created_at?: string
          memo?: string | null
          memo_ko?: string | null
          replied_at?: string | null
          sentence_id?: number
        }
        Relationships: [
          {
            foreignKeyName: "translation_checks_sentence_id_fkey"
            columns: ["sentence_id"]
            isOneToOne: true
            referencedRelation: "sentences"
            referencedColumns: ["id"]
          },
        ]
      }
      translation_terms: {
        Row: {
          answer_id: number
          created_at: string
          id: number
          is_followup: boolean
          ko: string
          source: string
        }
        Insert: {
          answer_id: number
          created_at?: string
          id?: never
          is_followup: boolean
          ko: string
          source: string
        }
        Update: {
          answer_id?: number
          created_at?: string
          id?: never
          is_followup?: boolean
          ko?: string
          source?: string
        }
        Relationships: [
          {
            foreignKeyName: "translation_terms_answer_id_fkey"
            columns: ["answer_id"]
            isOneToOne: false
            referencedRelation: "answers"
            referencedColumns: ["id"]
          },
        ]
      }
      work_sessions: {
        Row: {
          attempt_id: number | null
          ended_at: string | null
          exam_id: number | null
          id: number
          stage: string
          started_at: string
        }
        Insert: {
          attempt_id?: number | null
          ended_at?: string | null
          exam_id?: number | null
          id?: never
          stage: string
          started_at?: string
        }
        Update: {
          attempt_id?: number | null
          ended_at?: string | null
          exam_id?: number | null
          id?: never
          stage?: string
          started_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "work_sessions_attempt_id_fkey"
            columns: ["attempt_id"]
            isOneToOne: false
            referencedRelation: "attempts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "work_sessions_exam_id_fkey"
            columns: ["exam_id"]
            isOneToOne: false
            referencedRelation: "exams"
            referencedColumns: ["id"]
          },
        ]
      }
    }
    Views: {
      [_ in never]: never
    }
    Functions: {
      change_attempt_status: {
        Args: {
          p_actor: string
          p_attempt_id: number
          p_from: Database["public"]["Enums"]["attempt_status"]
          p_to: Database["public"]["Enums"]["attempt_status"]
        }
        Returns: boolean
      }
      create_attempt: {
        Args: { p_exam_id: number; p_name: string; p_pseudonym: string; p_student_no: string }
        Returns: number
      }
      change_exam_status: {
        Args: {
          p_actor: string
          p_exam_id: number
          p_from: Database["public"]["Enums"]["exam_status"]
          p_to: Database["public"]["Enums"]["exam_status"]
        }
        Returns: boolean
      }
      current_subquestion: { Args: { p_attempt_id: number }; Returns: number }
      delete_exam: {
        Args: { p_exam_id: number; p_professor_id: string }
        Returns: undefined
      }
      begin_ai_ask: {
        Args: { p_answer_id: number; p_lease_seconds: number; p_max_turns: number }
        Returns: string
      }
      record_leak_check: {
        Args: { p_exam_id: number; p_runs: Json }
        Returns: number[]
      }
      save_answer_highlights: {
        Args: { p_answer_id: number; p_copies: Json; p_rubric: Json }
        Returns: undefined
      }
      save_exam_setup: {
        Args: {
          p_bundles_only: boolean
          p_duration_minutes: number
          p_exam_id: number
          p_questions: Json
          p_title: string
        }
        Returns: undefined
      }
      submit_subquestion: {
        Args: { p_attempt_id: number; p_subquestion_id: number }
        Returns: string
      }
    }
    Enums: {
      attempt_status:
        | "issued"
        | "entered"
        | "in_progress"
        | "followup"
        | "translation_check"
        | "completed"
      bundle: "A" | "B" | "C" | "D"
      exam_language: "ko" | "en" | "zh"
      exam_status:
        | "draft"
        | "checking"
        | "ready"
        | "open"
        | "grading"
        | "graded"
      followup_kind: "reason" | "condition_change"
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
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])
    : never) = never,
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
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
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
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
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
  EnumName extends (DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
    : never) = never,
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
  CompositeTypeName extends (PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never) = never,
> = PublicCompositeTypeNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"]
    ? DefaultSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions]
    : never

export const Constants = {
  public: {
    Enums: {
      attempt_status: [
        "issued",
        "entered",
        "in_progress",
        "followup",
        "translation_check",
        "completed",
      ],
      bundle: ["A", "B", "C", "D"],
      exam_language: ["ko", "en", "zh"],
      exam_status: ["draft", "checking", "ready", "open", "grading", "graded"],
      followup_kind: ["reason", "condition_change"],
    },
  },
} as const
