#!/usr/bin/env bash
# Deploy worker/*.mjs to Cloudflare through the API (no wrangler needed).
# Auth: CLOUDFLARE_API_TOKEN if set (otherwise a proxy that injects it). Account: CLOUDFLARE_ACCOUNT_ID or the first account.
# Vars come from worker/wrangler.jsonc.
set -euo pipefail
cd "$(dirname "$0")/.."
API=https://api.cloudflare.com/client/v4
AUTH=()
[ -n "${CLOUDFLARE_API_TOKEN:-}" ] && AUTH=(-H "Authorization: Bearer $CLOUDFLARE_API_TOKEN")
ACCOUNT="${CLOUDFLARE_ACCOUNT_ID:-$(curl -sf "${AUTH[@]}" "$API/accounts" | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>console.log(JSON.parse(s).result[0].id))')}"
CONF=$(node -e '
const fs=require("fs");const c=JSON.parse(fs.readFileSync("worker/wrangler.jsonc","utf8").replace(/^\s*\/\/.*$/gm,"").replace(/,\s*\/\/.*$/gm,","));
const meta={main_module:"index.mjs",compatibility_date:c.compatibility_date,bindings:[...Object.entries(c.vars||{}).map(([name,text])=>({type:"plain_text",name,text})),
  ...(c.kv_namespaces||[]).map((k)=>({type:"kv_namespace",name:k.binding,namespace_id:k.id})),
  ...(c.ratelimits||[]).map((r)=>({type:"ratelimit",name:r.name,namespace_id:r.namespace_id,simple:r.simple}))],
  keep_bindings:["secret_text"],observability:c.observability};
console.log(JSON.stringify({name:c.name,meta}))')
NAME=$(node -e 'console.log(JSON.parse(process.argv[1]).name)' "$CONF")
META=$(node -e 'console.log(JSON.stringify(JSON.parse(process.argv[1]).meta))' "$CONF")
echo "deploying $NAME"
curl -sf "${AUTH[@]}" -X PUT "$API/accounts/$ACCOUNT/workers/scripts/$NAME" \
  -F "metadata=$META;type=application/json" \
  -F "index.mjs=@worker/index.mjs;type=application/javascript+module" \
  -F "ask.mjs=@worker/ask.mjs;type=application/javascript+module" \
  | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{const j=JSON.parse(s);if(!j.success){console.error(j.errors);process.exit(1)}console.log("uploaded", j.result.id, j.result.modified_on)})'
curl -sf "${AUTH[@]}" -X POST "$API/accounts/$ACCOUNT/workers/scripts/$NAME/subdomain" -H "content-type: application/json" -d '{"enabled":true,"previews_enabled":false}' >/dev/null
SUB=$(curl -sf "${AUTH[@]}" "$API/accounts/$ACCOUNT/workers/subdomain" | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>console.log(JSON.parse(s).result.subdomain))')
echo "live at https://$NAME.$SUB.workers.dev"
