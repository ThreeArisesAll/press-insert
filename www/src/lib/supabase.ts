import { createClient } from "@supabase/supabase-js";

// 获取环境变量
const supabaseUrl = import.meta.env.VITE_SUPABASE_URL;
const supabaseAnonKey = import.meta.env.VITE_SUPABASE_ANON_KEY;

if (!supabaseUrl || !supabaseAnonKey) {
  throw new Error("Missing Supabase environment variables. Please check your .env file.");
}

// 客户端 Supabase 实例（使用匿名密钥）
export const supabase = createClient(supabaseUrl, supabaseAnonKey);

// 注意：在 Vite 项目中，服务角色密钥不应该在客户端代码中使用
// 服务端操作应该通过 Edge Functions 进行
// 这里保留 supabaseAdmin 的定义仅用于类型兼容性，但不建议在客户端使用
export const supabaseAdmin = createClient(
  supabaseUrl,
  supabaseAnonKey, // 在客户端只能使用匿名密钥
  {
    auth: {
      autoRefreshToken: false,
      persistSession: false,
    },
  },
);

// 数据库类型定义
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

// 扩展数据库类型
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
