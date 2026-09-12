import { createClient } from "@supabase/supabase-js";
import { getRequiredEnv } from "./env.js";

export const TICKET_BUCKET = process.env.SUPABASE_TICKET_BUCKET || "onkosten-tickets";

export const supabaseAdmin = createClient(
  getRequiredEnv("SUPABASE_URL"),
  getRequiredEnv("SUPABASE_SERVICE_ROLE_KEY"),
  {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
    },
  },
);

export const ensureTicketBucket = async () => {
  const { data: buckets, error: listError } = await supabaseAdmin.storage.listBuckets();
  if (listError) throw listError;

  const exists = (buckets || []).some((bucket) => bucket.name === TICKET_BUCKET);
  if (exists) return;

  const { error: createError } = await supabaseAdmin.storage.createBucket(TICKET_BUCKET, {
    public: false,
    fileSizeLimit: "8MB",
    allowedMimeTypes: [
      "image/jpeg",
      "image/png",
      "image/webp",
      "image/heic",
      "image/heif",
    ],
  });

  if (createError && !/already exists/i.test(createError.message || "")) {
    throw createError;
  }
};
