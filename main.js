// Starts the app with the real Supabase connection.
import { config } from "./config.js";
import { createSupabaseData } from "./data.js";
import { start } from "./app.js";

const configured = Boolean(config.supabaseUrl && config.supabaseAnonKey && window.supabase);
const data = configured
  ? createSupabaseData(window.supabase.createClient(config.supabaseUrl, config.supabaseAnonKey))
  : null;

start({ data, config });
