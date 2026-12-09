#!/usr/bin/env sh
# One command on a fresh Linux server (Ubuntu or Debian, run as root or with sudo):
#   git clone https://github.com/tlweave2/realestate && cd realestate && sh deploy/install.sh crm.example.com
# Leave off the domain to serve plain http on port 3000. Run it again any time to update and restart.
set -eu
cd "$(dirname "$0")/.."
DOMAIN_ARG="${1:-}"

if ! command -v docker >/dev/null 2>&1; then
  echo "Installing Docker from get.docker.com..."
  curl -fsSL https://get.docker.com | sh
fi

rand() { head -c 48 /dev/urandom | od -An -tx1 | tr -d ' \n' | head -c "$1"; }

if [ ! -f .env ]; then
  cp .env.example .env
  sed -i "s|^DB_PASSWORD=.*|DB_PASSWORD=$(rand 32)|" .env
  sed -i "s|^DATABASE_URL=.*|DATABASE_URL=|" .env
  sed -i "s|^CRM_PASSWORD=.*|CRM_PASSWORD=$(rand 16)|" .env
  sed -i "s|^CRM_API_KEY=.*|CRM_API_KEY=$(rand 40)|" .env
  chmod 600 .env
  echo "Made .env with new random passwords."
fi

if [ -n "$DOMAIN_ARG" ]; then
  sed -i "s|^DOMAIN=.*|DOMAIN=$DOMAIN_ARG|; s|^COMPOSE_PROFILES=.*|COMPOSE_PROFILES=https|; s|^APP_BIND=.*|APP_BIND=127.0.0.1|" .env
fi

[ -d .git ] && git pull --ff-only || true
docker compose up -d --build

echo "Waiting for the app to start..."
i=0
until [ "$(docker compose ps app --format '{{.Health}}' 2>/dev/null)" = "healthy" ]; do
  i=$((i + 1)); [ "$i" -gt 60 ] && { echo "The app didn't come up. See: docker compose logs app"; exit 1; }
  sleep 3
done

. ./.env
if [ -n "${DOMAIN:-}" ]; then URL="https://$DOMAIN"; else URL="http://$(hostname -I | awk '{print $1}'):${APP_PORT:-3000}"; fi
echo
echo "Running at $URL"
echo "Sign in with any user name and the password: $CRM_PASSWORD"
echo "API key for /api/v1 (x-api-key header): $CRM_API_KEY"
echo "Add REAPI_KEY to .env and run this again when there's a RealEstateAPI account."
