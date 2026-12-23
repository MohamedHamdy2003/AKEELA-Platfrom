#!/usr/bin/env bash
set -euo pipefail
image="${1:?Image digest required}"; sha="${2:?Commit SHA required}"
export ADMIN_IMAGE="${3:?Admin image digest required}"
export RESTAURANT_IMAGE="${4:?Restaurant image digest required}"
export DELIVERY_IMAGE="${5:?Delivery image digest required}"
for frontend_image in "$ADMIN_IMAGE" "$RESTAURANT_IMAGE" "$DELIVERY_IMAGE"; do
 [[ "$frontend_image" =~ ^ghcr\.io/[a-z0-9._/-]+@sha256:[a-f0-9]{64}$ ]] || { echo 'Invalid frontend image reference.' >&2; exit 1; }
done
[[ "$image" =~ ^ghcr\.io/[a-z0-9._/-]+@sha256:[a-f0-9]{64}$ && "$sha" =~ ^[a-f0-9]{40}$ ]] || { echo 'Invalid immutable release reference.' >&2; exit 1; }
root=/opt/akeela; release="$root/releases/$sha"
[[ -f "$root/.env.production" && -f "$release/compose.production.yml" ]] || { echo 'Production environment/release assets are missing.' >&2; exit 1; }
exec 9>"$root/deploy.lock"; flock -w 120 9
chmod 600 "$root/.env.production"
export API_IMAGE="$image"
backup_tmp=""
backup_final=""
cutover_started=0
cleanup_on_exit() {
 local rc=$?
 if [[ -n "$backup_tmp" && -f "$backup_tmp" ]]; then rm -f "$backup_tmp"; fi
 if (( rc != 0 )); then
  echo "Release $sha failed with exit code $rc." >&2
  if [[ -n "$backup_final" && -f "$backup_final" ]]; then
   echo "Pre-migration DB backup preserved at: $backup_final" >&2
  fi
  if (( cutover_started == 1 )) && [[ -f "$root/images.env" ]]; then
   echo "Attempting automatic container rollback to previous release images..." >&2
   (
    set -a
    # shellcheck disable=SC1091
    source "$root/images.env"
    set +a
    prev_sha="$(head -n 1 "$root/current-release" 2>/dev/null || true)"
    prev_compose="$release/compose.production.yml"
    if [[ -n "$prev_sha" && -f "$root/releases/$prev_sha/compose.production.yml" ]]; then
     prev_compose="$root/releases/$prev_sha/compose.production.yml"
    fi
    export CADDY_CONFIG_DIR="$root/caddy"
    docker compose -p akeela --env-file "$root/.env.production" -f "$prev_compose" up -d --no-deps --wait --wait-timeout 90 api admin restaurant delivery || true
   )
  fi
 fi
 exit "$rc"
}
trap cleanup_on_exit EXIT

# Validate candidate Caddy configuration from this release BEFORE mutating DB or live Caddy config.
CADDY_CONFIG_DIR="$release/deploy" docker compose -p akeela --env-file "$root/.env.production" -f "$release/compose.production.yml" config --quiet
CADDY_CONFIG_DIR="$release/deploy" docker compose -p akeela --env-file "$root/.env.production" -f "$release/compose.production.yml" pull api admin restaurant delivery
CADDY_CONFIG_DIR="$release/deploy" docker compose -p akeela --env-file "$root/.env.production" -f "$release/compose.production.yml" run --rm --no-deps caddy caddy validate --config /etc/caddy/Caddyfile

# Sync validated Caddy config into stable directory in-place (preserving file
# inodes so single-file Docker bind mounts observe updates on caddy reload).
install -d -m 0755 "$root/caddy"
for cfg in Caddyfile routes.caddy frontend-routes.caddy; do
 cat "$release/deploy/$cfg" > "$root/caddy/$cfg"
 chmod 0644 "$root/caddy/$cfg"
done
export CADDY_CONFIG_DIR="$root/caddy"
compose=(docker compose -p akeela --env-file "$root/.env.production" -f "$release/compose.production.yml")

"${compose[@]}" up -d --wait --wait-timeout 90 postgres
install -d -m 0700 "$root/backups"
backup_ts="$(date -u +%Y%m%dT%H%M%SZ)"
backup_tmp="$root/backups/.pre-migration-$backup_ts-$sha.sql.gz.tmp"
backup_final="$root/backups/pre-migration-$backup_ts-$sha.sql.gz"
(umask 077 && "${compose[@]}" exec -T postgres pg_dump -U akeela -d akeela | gzip -c > "$backup_tmp")
mv "$backup_tmp" "$backup_final"
backup_tmp=""
ls -1dt "$root/backups"/pre-migration-*.sql.gz 2>/dev/null | tail -n +6 | xargs -r rm -f
"${compose[@]}" run --rm --no-deps init
cutover_started=1
"${compose[@]}" up -d --no-deps --wait --wait-timeout 120 api
"${compose[@]}" up -d --no-deps --wait --wait-timeout 120 admin restaurant delivery
caddy_mount="$(docker inspect --format '{{range .Mounts}}{{if eq .Destination "/etc/caddy/Caddyfile"}}{{.Source}}{{end}}{{end}}' akeela-caddy-1 2>/dev/null || true)"
if [[ "$caddy_mount" == "$root/caddy/Caddyfile" ]] && "${compose[@]}" exec -T caddy caddy reload --config /etc/caddy/Caddyfile; then
 true
else
 "${compose[@]}" up -d --no-deps --wait --wait-timeout 60 caddy
fi
base="$("${compose[@]}" exec -T api node -p 'process.env.PUBLIC_BASE_URL')"
[[ "$base" =~ ^https://[a-zA-Z0-9.-]+$ ]] || { echo 'Invalid PUBLIC_BASE_URL.' >&2; exit 1; }
curl --fail --silent --show-error --retry 12 --retry-all-errors --retry-delay 5 --max-time 10 "$base/api/v1/health/ready" -o /dev/null
deletion_page="$(curl --fail --silent --show-error --retry 12 --retry-all-errors --retry-delay 5 --max-time 10 "$base/account-deletion")"
grep -q 'delete-form' <<<"$deletion_page"
while IFS= read -r frontend_domain; do
 [[ "$frontend_domain" =~ ^[a-zA-Z0-9.-]+$ ]] || exit 1
 curl --fail --silent --show-error --retry 12 --retry-all-errors --retry-delay 5 --max-time 10 "https://$frontend_domain/" -o /dev/null
 curl --fail --silent --show-error --retry 12 --retry-all-errors --retry-delay 5 --max-time 10 "https://$frontend_domain/api/v1/health/live" -o /dev/null
done < <("${compose[@]}" exec -T caddy printenv ADMIN_DOMAIN VENDOR_DOMAIN DELIVERY_DOMAIN)
cutover_started=0
current_sha=""
if [[ -f "$root/current-release" ]]; then
 current_sha="$(head -n 1 "$root/current-release" || true)"
 if [[ "$current_sha" != "$sha" ]]; then
  cp "$root/current-release" "$root/previous-release"
  if [[ -f "$root/images.env" ]]; then cp "$root/images.env" "$root/previous-images.env"; fi
 fi
fi
printf '%s\n%s\n' "$sha" "$image" > "$root/current-release"
printf 'API_IMAGE=%s\nADMIN_IMAGE=%s\nRESTAURANT_IMAGE=%s\nDELIVERY_IMAGE=%s\n' "$image" "$ADMIN_IMAGE" "$RESTAURANT_IMAGE" "$DELIVERY_IMAGE" | tee "$release/images.env" > "$root/images.env"
prev_sha=""
if [[ -f "$root/previous-release" ]]; then prev_sha="$(head -n 1 "$root/previous-release" || true)"; fi
while IFS= read -r old_dir; do
 old_name="$(basename "$old_dir")"
 if [[ "$old_name" == "$sha" || ( -n "$prev_sha" && "$old_name" == "$prev_sha" ) ]]; then continue; fi
 rm -rf "$old_dir"
done < <(ls -1dt "$root/releases"/* 2>/dev/null | tail -n +6)
docker image prune -f --filter "until=168h" >/dev/null 2>&1 || true
printf 'Release %s passed HTTPS readiness.\n' "$sha"
