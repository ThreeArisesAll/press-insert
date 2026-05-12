/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_SUPABASE_URL: string;
  readonly VITE_SUPABASE_ANON_KEY: string;
  readonly VITE_PADDLE_CLIENT_TOKEN: string;
  readonly VITE_APP_URL: string;
  readonly VITE_SITE_URL?: string;
  readonly VITE_GA_MEASUREMENT_ID?: string;
  readonly VITE_DOWNLOAD_URL_WINDOWS?: string;
  readonly VITE_DOWNLOAD_URL_MACOS?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
