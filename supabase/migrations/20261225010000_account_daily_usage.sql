-- Optional multi-device sync table for aggregate daily token usage.
-- Stores strictly numeric daily counters per (user, device, day, provider, model).
-- Never stores prompts, completions, file paths, or source code.

CREATE TABLE IF NOT EXISTS public.account_daily_usage (
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  device_id text NOT NULL,
  day date NOT NULL,
  provider text NOT NULL,
  model text NOT NULL,
  uncached_input_tokens bigint NOT NULL DEFAULT 0 CHECK (uncached_input_tokens >= 0),
  cached_input_tokens bigint NOT NULL DEFAULT 0 CHECK (cached_input_tokens >= 0),
  cache_creation_tokens bigint NOT NULL DEFAULT 0 CHECK (cache_creation_tokens >= 0),
  output_tokens bigint NOT NULL DEFAULT 0 CHECK (output_tokens >= 0),
  reasoning_tokens bigint NOT NULL DEFAULT 0 CHECK (reasoning_tokens >= 0),
  total_tokens bigint NOT NULL DEFAULT 0 CHECK (total_tokens >= 0),
  cost_usd numeric(14, 6) NOT NULL DEFAULT 0 CHECK (cost_usd >= 0),
  cache_savings_usd numeric(14, 6) NOT NULL DEFAULT 0 CHECK (cache_savings_usd >= 0),
  sessions integer NOT NULL DEFAULT 0 CHECK (sessions >= 0),
  records integer NOT NULL DEFAULT 0 CHECK (records >= 0),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, device_id, day, provider, model)
);

CREATE INDEX IF NOT EXISTS account_daily_usage_user_day_idx
  ON public.account_daily_usage (user_id, day DESC);

ALTER TABLE public.account_daily_usage ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Users read own daily usage" ON public.account_daily_usage;
CREATE POLICY "Users read own daily usage"
  ON public.account_daily_usage
  FOR SELECT
  USING (auth.uid() = user_id);

DROP POLICY IF EXISTS "Users upsert own daily usage" ON public.account_daily_usage;
CREATE POLICY "Users upsert own daily usage"
  ON public.account_daily_usage
  FOR INSERT
  WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "Users update own daily usage" ON public.account_daily_usage;
CREATE POLICY "Users update own daily usage"
  ON public.account_daily_usage
  FOR UPDATE
  USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "Users delete own daily usage" ON public.account_daily_usage;
CREATE POLICY "Users delete own daily usage"
  ON public.account_daily_usage
  FOR DELETE
  USING (auth.uid() = user_id);
