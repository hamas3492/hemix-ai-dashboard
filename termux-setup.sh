#!/data/data/com.termux/files/usr/bin/bash
# ============================================================
# HEMIX AI — setup for Termux (Android)
# Usage:  bash termux-setup.sh
# Then:   ./start.sh
# ============================================================
set -e

echo "==> 1/5 updating packages"
pkg update -y && pkg upgrade -y

echo "==> 2/5 installing system packages"
pkg install -y python nodejs git libxml2 libxslt clang make

echo "==> 3/5 python deps (this can take a few minutes)"
pip install --upgrade pip
pip install numpy
pip install -r ml/requirements.txt

echo "==> 4/5 node deps for the WhatsApp bridge"
cd whatsapp-bridge
npm install --omit=dev
cd ..

echo "==> 5/5 keeping Android from killing the processes"
termux-wake-lock || echo "wake-lock unavailable, install Termux:API for reliability"

cat > start.sh << 'START'
#!/data/data/com.termux/files/usr/bin/bash
# Starts the ML service, then the WhatsApp bridge. Ctrl+C stops both.
cd "$(dirname "$0")"
termux-wake-lock 2>/dev/null

if [ ! -f ml/artifacts/model.joblib ]; then
  echo "No trained model found, training now..."
  python ml/train.py --data ml/dataset_v2.csv --out ml/artifacts
fi

python ml/app.py &
ML_PID=$!
sleep 3
curl -s http://127.0.0.1:5000/health > /dev/null && echo "ML service: OK on port 5000" || echo "ML service did not start, check the log"

cd whatsapp-bridge
[ -f .env ] || cp .env.example .env
node bridge.js
kill $ML_PID 2>/dev/null
START
chmod +x start.sh

echo ""
echo "Setup done."
echo "1. edit whatsapp-bridge/.env  (FLASK_URL, ADMIN_NUMBER)"
echo "2. ./start.sh"
echo "3. scan the QR from WhatsApp -> Linked devices"
