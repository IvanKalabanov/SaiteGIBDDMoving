#!/bin/bash
set -euo pipefail

APP_DIR=/var/www/portal
REPO=https://github.com/IvanKalabanov/SaiteGIBDDMoving.git

export DEBIAN_FRONTEND=noninteractive
apt-get update
apt-get install -y curl git nginx ufw
curl -fsSL https://deb.nodesource.com/setup_22.x | bash -
apt-get install -y nodejs python3 make g++
npm install -g pm2

mkdir -p "$APP_DIR"
if [ ! -d "$APP_DIR/.git" ]; then
  git clone "$REPO" "$APP_DIR"
else
  git -C "$APP_DIR" pull --ff-only
fi

cd "$APP_DIR"
npm ci
npm run build

mkdir -p "$APP_DIR/db"
if [ ! -f /etc/portal.env ]; then
  SECRET=$(node -e "console.log(require('crypto').randomBytes(32).toString('hex'))")
  cat > /etc/portal.env <<EOF
NODE_ENV=production
PORT=4000
JWT_SECRET=$SECRET
DB_PATH=$APP_DIR/db/app.db
EOF
  chmod 600 /etc/portal.env
fi

set -a
# shellcheck disable=SC1091
. /etc/portal.env
set +a

pm2 delete portal 2>/dev/null || true
pm2 start server/index.js --name portal --cwd "$APP_DIR"
pm2 save
pm2 startup systemd -u root --hp /root | tail -n 1 | bash || true

cat > /etc/nginx/sites-available/portal <<'NGINX'
server {
    listen 80 default_server;
    listen [::]:80 default_server;
    server_name _;
    client_max_body_size 12m;

    location / {
        proxy_pass http://127.0.0.1:4000;
        proxy_http_version 1.1;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection "upgrade";
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_read_timeout 86400;
    }
}
NGINX

rm -f /etc/nginx/sites-enabled/default
ln -sfn /etc/nginx/sites-available/portal /etc/nginx/sites-enabled/portal
nginx -t
systemctl reload nginx
ufw allow OpenSSH
ufw allow 80
ufw allow 443
ufw --force enable

echo
echo "Готово. Сайт: http://$(curl -s4 ifconfig.me || hostname -I | awk '{print $1}')"
echo "База: $APP_DIR/db/app.db — при git pull не удаляется."
