import { createClient } from "@supabase/supabase-js";

// Get environment variables
const supabaseUrl = import.meta.env.VITE_SUPABASE_URL;
const supabaseAnonKey = import.meta.env.VITE_SUPABASE_ANON_KEY;

if (!supabaseUrl || !supabaseAnonKey) {
  throw new Error("Missing Supabase environment variables. Please check your .env file.");
}

// Client Supabase instance (using anonymous key)
export const supabase = createClient(supabaseUrl, supabaseAnonKey);

// Note: In Vite projects, service role keys should not be used in client-side code
// Server-side operations should go through Edge Functions
// Here we keep the supabaseAdmin definition only for type compatibility, but it's not recommended to use on the client
export const supabaseAdmin = createClient(
  supabaseUrl,
  supabaseAnonKey, // Only anonymous key should be used on the client
  { auth: { autoRefreshToken: false, persistSession: false } },
);

// Database type definitions
export interface License {
  id: string;
  license_key: string;
  created_at: string;
  updated_at: string;
  status: "active" | "inactive" | "expired" | "revoked";
  owner_email?: string;
  purchase_amount?: number;
  currency: string;
  seats: number;
  expires_at?: string;
  metadata: Record<string, unknown>;
}

export interface LicenseActivation {
  id: string;
  license_id: string;
  instance_id: string;
  created_at: string;
  last_validated_at?: string;
  status: "active" | "inactive" | "revoked";
  device_info: Record<string, unknown>;
  activation_label?: string;
}

// Extended database types
export interface Database {
  public: {
    Tables: {
      licenses: {
        Row: License;
        Insert: Omit<License, "id" | "created_at" | "updated_at">;
        Update: Partial<Omit<License, "id" | "created_at">>;
      };
      license_activations: {
        Row: LicenseActivation;
        Insert: Omit<LicenseActivation, "id" | "created_at">;
        Update: Partial<Omit<LicenseActivation, "id" | "created_at">>;
      };
    };
  };
}
