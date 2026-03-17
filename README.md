# Wish List Bot

iPhone Shortcut → Claude AI → Google Sheets wishlist tracker.

## How it works

Send a plain-English message → Claude parses it into structured data → a row is appended to your Google Sheet with a color-coded background:

- 🟢 Green = high priority ("really want", "need badly")
- 🟠 Orange = medium priority (default)
- 🔴 Red = low priority ("maybe", "not really")

**Sheet columns:** A=Item, B=Link, C=Notes, D=Location

---

## Setup

### 1. Install dependencies

```bash
npm install
```

### 2. Create your `.env` file

```bash
cp .env.example .env
```

Edit `.env` and fill in:
- `ANTHROPIC_API_KEY` — from https://console.anthropic.com
- `SPREADSHEET_ID` — the ID from your Google Sheet URL:
  `https://docs.google.com/spreadsheets/d/THIS_PART_HERE/edit`

### 3. Place your Google credentials

Download `credentials.json` from Google Cloud Console (OAuth 2.0 Desktop App) and place it in the project root.

See PLAN.md section 3 for the full Google Cloud Console setup steps.

### 4. Run the first-time Google auth flow

```bash
node auth.js
```

This will:
1. Print a URL — open it in your browser
2. Sign in with Google and grant access
3. Copy the code from the browser → paste it back in the terminal
4. Save `token.json` (do not commit this file)

### 5. Start the server

```bash
npm start
```

The server runs on port 3000 (or `$PORT` if set).

---

## Testing locally

### curl

```bash
# High priority (green row)
curl -X POST http://localhost:3000/add \
  -H "Content-Type: application/json" \
  -d '{"text":"Add AirPods Pro, link is amazon.com/xyz, notes: noise cancelling, ship to NYC, I want it badly"}'

# Medium priority (orange row)
curl -X POST http://localhost:3000/add \
  -H "Content-Type: application/json" \
  -d '{"text":"Add a new coffee mug"}'

# Low priority (red row)
curl -X POST http://localhost:3000/add \
  -H "Content-Type: application/json" \
  -d '{"text":"Add some random book, not really that interested"}'

# Health check
curl http://localhost:3000/health
```

### ngrok (for iPhone Shortcut testing before deploy)

```bash
ngrok http 3000
# Outputs: https://abc123.ngrok-free.app
# Use this URL in your iPhone Shortcut
```

---

## iPhone Shortcut Setup

1. Open **Shortcuts** app on iPhone
2. New Shortcut → **+** → Add Action → search "Get Contents of URL"
3. Configure:
   - **URL:** `http://YOUR_SERVER_IP:3000/add` (local) or your Railway URL (prod)
   - **Method:** POST
   - **Headers:** `Content-Type` = `application/json`
   - **Request Body:** JSON
     - Key: `text`
     - Value: **Ask Each Time** (or a Shortcut input variable)
4. Optionally add a **Show Result** action to see the server response

---

## Deploy to Railway

Railway has no persistent filesystem, so `credentials.json` and `token.json` must be stored as environment variables.

### 1. Base64-encode your credential files (run locally)

```bash
cat credentials.json | base64 | tr -d '\n'
cat token.json | base64 | tr -d '\n'
```

### 2. Push to GitHub

Make sure `.gitignore` excludes `credentials.json`, `token.json`, and `.env`.

```bash
git init
git add .
git commit -m "initial commit"
git remote add origin YOUR_GITHUB_REPO_URL
git push -u origin main
```

### 3. Create Railway project

1. Go to https://railway.app → New Project → Deploy from GitHub repo
2. Select your repo

### 4. Set environment variables in Railway dashboard

| Key | Value |
|-----|-------|
| `ANTHROPIC_API_KEY` | your Anthropic key |
| `SPREADSHEET_ID` | your Google Sheet ID |
| `GOOGLE_CREDENTIALS_BASE64` | output from step 1 (credentials.json) |
| `GOOGLE_TOKEN_BASE64` | output from step 1 (token.json) |

Railway injects `PORT` automatically — no need to set it.

### 5. Deploy

Railway auto-deploys on push. Your public URL will look like:
`https://wish-list-bot-production.up.railway.app`

Update your iPhone Shortcut URL to the Railway URL.

---

## Example messages

```
Add AirPods Pro, link is amazon.com/xyz, notes: noise cancelling, ship to NYC, I want it badly
Add a coffee mug
Add some random book, not that interested, link is books.com/abc, ship to LA
Add Sony WH-1000XM5, I need these, notes: check if on sale
```
