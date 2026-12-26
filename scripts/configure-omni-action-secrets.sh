#!/usr/bin/env bash
set -euo pipefail

PROJECT_REF="cgdfrmdghosgtvvprmix"
command -v supabase >/dev/null 2>&1 || { echo "Install the Supabase CLI first." >&2; exit 1; }
command -v openssl >/dev/null 2>&1 || { echo "OpenSSL is required to generate secure secrets." >&2; exit 1; }

env_file="$(mktemp)"
chmod 600 "$env_file"
trap 'rm -f "$env_file"' EXIT HUP INT TERM

encryption_key="$(openssl rand -base64 32 | tr -d '\n')"
worker_token="$(openssl rand -hex 32)"
{
  printf 'OMNI_ACTION_ENCRYPTION_KEY=%s\n' "$encryption_key"
  printf 'OMNI_ACTION_WORKER_TOKEN=%s\n' "$worker_token"
} > "$env_file"
unset encryption_key worker_token

echo "Uploading generated Omni Action Engine secrets to Supabase project $PROJECT_REF..."
supabase secrets set --project-ref "$PROJECT_REF" --env-file "$env_file"
echo "Secrets uploaded. Temporary secret file will now be removed."
