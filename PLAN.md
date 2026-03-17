# Wishlist Bot — Complete Implementation Plan

## 1. Final File Structure

```
Wish_List_Bot/
├── server.js
├── auth.js
├── sheetsClient.js
├── claudeParser.js
├── colorMap.js
├── package.json
├── .env
├── .env.example
├── .gitignore
├── credentials.json          ← downloaded from Google Cloud Console, never committed
├── token.json                ← auto-generated on first auth run, never committed
└── README.md
```

> The spec lists 5 files but we separate concerns into 7 JS modules. This keeps `server.js` clean and each unit independently testable.

---

## 2. Exact npm Dependencies

```json
{
  "name": "wish-list-bot",
  "version": "1.0.0",
  "description": "iPhone shortcut → Claude AI → Google Sheets wishlist bot",
  "main": "server.js",
  "engines": {
    "node": ">=18.0.0"
  },
  "scripts": {
    "start": "node server.js",
    "auth": "node auth.js"
  },
  "dependencies": {
    "@anthropic-ai/sdk": "^0.20.9",
    "dotenv": "^16.4.5",
    "express": "^4.19.2",
    "googleapis": "^140.0.1"
  }
}
```

**Version rationale:**
- `@anthropic-ai/sdk ^0.20.9` — stable `messages.create` API
- `googleapis ^140.0.1` — Sheets v4 API, stable across v140+
- `express ^4.19.2` — Express 4 LTS (Express 5 still in RC)
- `dotenv ^16.4.5` — for local dev; Railway injects env vars natively

---

## 3. Google Cloud Console Setup

1. Go to https://console.cloud.google.com → New Project → name it `WishListBot`
2. APIs & Services → Library → search "Google Sheets API" → Enable
3. APIs & Services → Credentials → Create Credentials → OAuth client ID
4. If prompted: configure consent screen
   - User Type: External
   - App name: WishListBot
   - Add your Google account as a Test User
   - Status "Testing" is fine for personal use
5. Application type: **Desktop app** ← CRITICAL (not "Web application")
6. Name: WishListBot Desktop Client → Create → Download JSON
7. Rename downloaded file to `credentials.json` → place in project root

The `credentials.json` top-level key will be `"installed"` (not `"web"`). `auth.js` reads `credentials.installed`.

**Create the Google Sheet:**
1. sheets.google.com → New blank spreadsheet → name it "Wish List"
2. Add header row: A1=Item, B1=Link, C1=Notes, D1=Location
3. Copy the Spreadsheet ID from the URL:
   `https://docs.google.com/spreadsheets/d/SPREADSHEET_ID_HERE/edit`
4. Set as `SPREADSHEET_ID` in `.env`

---

## 4. File-by-File Implementation

---

### `colorMap.js` — Priority → color mapping

```js
// Google Sheets API uses RGB floats 0-1, NOT hex strings
const COLOR_MAP = {
  high:   { red: 0,    green: 1,   blue: 0 },  // #00FF00 green
  medium: { red: 1,    green: 0.6, blue: 0 },  // #FF9900 orange
  low:    { red: 1,    green: 0,   blue: 0 },  // #FF0000 red
};

function getPriorityColor(priority) {
  return COLOR_MAP[priority] ?? COLOR_MAP['medium'];
}

module.exports = { getPriorityColor };
```

> **Gotcha:** RGB values are 0–1 floats, NOT 0–255 integers or hex strings. This is the #1 Sheets API color mistake.

---

### `auth.js` — OAuth2 flow

**Exports:** `getAuthClient()` — used by `server.js` at startup

**Logic flow:**

```
getAuthClient()
  ├── Check GOOGLE_CREDENTIALS_BASE64 env var first (Railway)
  │   └── else: read credentials.json from disk
  ├── Parse credentials → extract client_id, client_secret, redirect_uris[0]
  ├── Construct OAuth2Client(clientId, clientSecret, redirectUri)
  ├── Check GOOGLE_TOKEN_BASE64 env var first (Railway)
  │   └── else: read token.json from disk
  ├── oauth2Client.setCredentials(token)
  ├── Attach token refresh listener (auto-save refreshed tokens)
  └── Return oauth2Client

main() [runs when: node auth.js directly]
  ├── Construct OAuth2Client (same as above)
  ├── generateAuthUrl({ access_type: "offline", scope: SCOPES })
  ├── Print URL → readline prompt for code
  ├── oauth2Client.getToken(code) → get tokens
  ├── Write to token.json
  └── Print "Auth successful. token.json saved."
```

**Scope:** `https://www.googleapis.com/auth/spreadsheets`

**Token refresh listener (important):**
```js
oauth2Client.on('tokens', (tokens) => {
  const existing = JSON.parse(fs.readFileSync('token.json', 'utf8'));
  fs.writeFileSync('token.json', JSON.stringify({ ...existing, ...tokens }));
});
```
Without this, the in-memory client refreshes fine but disk file becomes stale after 1 hour.

**Error cases to handle:**
- `credentials.json` missing → clear error: "credentials.json not found. Download from Google Cloud Console."
- `credentials.json` has `"web"` key instead of `"installed"` → redirect_uri_mismatch. Detect and throw helpful error.
- `token.json` missing → throw: "Run: node auth.js first"
- `token.json` corrupted → catch JSON.parse error, delete file, instruct re-auth
- Wrong auth code → catch `getToken()` error, print helpful message, exit cleanly

---

### `claudeParser.js` — Claude AI extraction

**Export:** `async function parseWishlistItem(rawText)` → `{ item, link, notes, location, priority }`

**The exact Claude prompt:**

```
You are a wishlist item parser. Extract structured information from the user's message.

Return ONLY a valid JSON object — no markdown, no explanation, no extra text.

Required JSON fields:
{
  "item": "<product/item name as a clean string>",
  "link": "<URL if mentioned, else 'N/A'>",
  "notes": "<any notes or descriptions, else 'N/A'>",
  "location": "<shipping city/location if mentioned, else 'NYC'>",
  "priority": "<'high' | 'medium' | 'low'>"
}

Priority rules:
- "high" if user expresses strong desire: "really want", "need", "badly", "must have", "love", "dying for"
- "low" if user expresses weak desire: "not really", "maybe", "if cheap", "just curious", "not urgent"
- "medium" for everything else or if no desire level is mentioned

User message:
"""
${rawText}
"""
```

> Triple-quoted delimiters prevent prompt injection if the user's message contains "ignore previous instructions".

**Claude API call:**
```js
const response = await anthropic.messages.create({
  model: "claude-3-5-sonnet-20241022",  // fast + cheap for structured extraction
  max_tokens: 256,
  messages: [{ role: "user", content: prompt }]
});
const content = response.content[0].text;
```

**JSON extraction (handle markdown fences):**
```js
const cleaned = content.replace(/```json\n?|```/g, '').trim();
const parsed = JSON.parse(cleaned);
```

**Validation after parsing:**
```js
function validateParsed(obj) {
  if (!obj.item || typeof obj.item !== 'string') throw new Error('Missing item field');
  obj.link = obj.link || 'N/A';
  obj.notes = obj.notes || 'N/A';
  obj.location = obj.location || 'NYC';
  const validPriorities = ['high', 'medium', 'low'];
  if (!validPriorities.includes(obj.priority)) obj.priority = 'medium';
  return obj;
}
```

**Edge cases:**
- Empty `rawText` → validate before calling Claude, caller gets 400
- Claude wraps JSON in markdown fences → strip before `JSON.parse`
- API timeout → catch and rethrow with "Claude parsing failed: {error}"
- `response.content[0]` undefined → API error, rethrow

---

### `sheetsClient.js` — Google Sheets operations

**Exports:**
- `async function appendRow(auth, spreadsheetId, rowData)` → `{ updatedRange, rowIndex }`
- `async function colorRow(auth, spreadsheetId, rowIndex, priority)`

**`appendRow` — exact API call:**
```js
const response = await sheets.spreadsheets.values.append({
  spreadsheetId,
  range: 'Sheet1!A:D',
  valueInputOption: 'RAW',           // NOT 'USER_ENTERED' — avoids reinterpreting URLs/dates
  insertDataOption: 'INSERT_ROWS',   // always inserts new row, never overwrites
  requestBody: {
    values: [rowData]  // e.g. [["AirPods Pro", "amazon.com/xyz", "noise cancelling", "NYC"]]
  }
});
```

**How to determine row index after append — critical:**

Response includes `updates.updatedRange` like `"Sheet1!A5:D5"`:
```js
const updatedRange = response.data.updates.updatedRange;
const rowNumber = parseInt(updatedRange.split('!')[1].match(/\d+/)[0], 10);  // 5 (1-based)
const rowIndex = rowNumber - 1;  // 4 (0-based, for batchUpdate)
```

> This is the ONLY reliable way. Do NOT count rows — race condition if multiple items added simultaneously.

**`colorRow` — exact batchUpdate call:**
```js
await sheets.spreadsheets.batchUpdate({
  spreadsheetId,
  requestBody: {
    requests: [{
      repeatCell: {
        range: {
          sheetId: 0,              // integer tab ID (0 = first tab)
          startRowIndex: rowIndex, // 0-based, inclusive
          endRowIndex: rowIndex + 1,
          startColumnIndex: 0,     // column A
          endColumnIndex: 4        // column E exclusive → covers A-D
        },
        cell: {
          userEnteredFormat: {
            backgroundColor: color  // { red, green, blue } floats 0-1
          }
        },
        fields: "userEnteredFormat.backgroundColor"  // REQUIRED — prevents wiping other formatting
      }
    }]
  }
});
```

> **Two critical distinctions:**
> - `sheetId` (integer, tab-level ID) ≠ `spreadsheetId` (string, URL ID)
> - The `fields` mask is NOT optional — omitting it resets all cell formatting (fonts, borders, etc.)

**Error handling:**
- `updatedRange` undefined → log full response and throw
- `colorRow` fails after `appendRow` succeeds → log warning but return success (partial success acceptable, row exists just uncolored)

---

### `server.js` — Express webhook server

**Startup sequence:**
```js
require('dotenv').config();

// Fail fast on missing env vars
const REQUIRED_ENV = ['ANTHROPIC_API_KEY', 'SPREADSHEET_ID'];
for (const key of REQUIRED_ENV) {
  if (!process.env[key]) {
    console.error(`Missing required environment variable: ${key}`);
    process.exit(1);
  }
}

// Initialize auth once at startup, not per-request
let authClient;
initAuth().catch(err => { console.error('Auth failed:', err.message); process.exit(1); });
```

**Middleware:**
```js
app.use(express.json());
app.use(express.urlencoded({ extended: true }));  // handles form submissions from Shortcuts
app.use(express.text());                           // handles text/plain body from some Shortcut configs
```

**Endpoints:**
```
GET  /health  → { status: 'ok' }  (Railway health check)
POST /add     → main flow
```

**POST /add flow:**
```
1. Normalize body: handle JSON, urlencoded, or plain text
2. Validate: text must be non-empty string → 400 if not
3. claudeParser.parseWishlistItem(text) → parsed
4. sheetsClient.appendRow(auth, SPREADSHEET_ID, [item, link, notes, location]) → { rowIndex }
5. sheetsClient.colorRow(auth, SPREADSHEET_ID, rowIndex, priority) → log warning if fails
6. Return 200: { success: true, item, priority, row: rowIndex + 1 }
```

**Port binding:**
```js
const PORT = process.env.PORT || 3000;
app.listen(PORT, '0.0.0.0', () => { ... });
```

> `0.0.0.0` is REQUIRED on Railway — `localhost` binding causes health check failures.

**Guard against startup race condition:**
```js
if (!authClient) return res.status(503).json({ error: 'Server not ready' });
```

---

### `.env.example`

```
ANTHROPIC_API_KEY=your_anthropic_api_key_here
SPREADSHEET_ID=your_google_spreadsheet_id_here
PORT=3000
```

### `.gitignore`

```
node_modules/
.env
credentials.json
token.json
*.log
```

---

## 5. Complete API Call Reference

### Claude — `messages.create`
```js
anthropic.messages.create({
  model: "claude-3-5-sonnet-20241022",
  max_tokens: 256,
  messages: [{ role: "user", content: promptString }]
})
// Access result: response.content[0].text
```

### Sheets — `values.append`
```js
sheets.spreadsheets.values.append({
  spreadsheetId: string,
  range: "Sheet1!A:D",
  valueInputOption: "RAW",
  insertDataOption: "INSERT_ROWS",
  requestBody: { values: [[item, link, notes, location]] }
})
// Row index: parseInt(response.data.updates.updatedRange.split('!')[1].match(/\d+/)[0]) - 1
```

### Sheets — `spreadsheets.batchUpdate` (color)
```js
sheets.spreadsheets.batchUpdate({
  spreadsheetId: string,
  requestBody: {
    requests: [{
      repeatCell: {
        range: { sheetId: 0, startRowIndex: N, endRowIndex: N+1, startColumnIndex: 0, endColumnIndex: 4 },
        cell: { userEnteredFormat: { backgroundColor: { red: R, green: G, blue: B } } },
        fields: "userEnteredFormat.backgroundColor"
      }
    }]
  }
})
```

---

## 6. Railway Deployment

**Problem:** Railway has no persistent filesystem. `token.json` is lost on each deploy.

**Solution:** Store credentials and token as base64-encoded environment variables.

**Steps:**
1. Run `node auth.js` locally first → generates `token.json`
2. Base64-encode both files:
   ```bash
   cat credentials.json | base64 | tr -d '\n'  # → GOOGLE_CREDENTIALS_BASE64
   cat token.json | base64 | tr -d '\n'         # → GOOGLE_TOKEN_BASE64
   ```
3. In Railway dashboard → Variables tab, add:
   - `ANTHROPIC_API_KEY`
   - `SPREADSHEET_ID`
   - `GOOGLE_CREDENTIALS_BASE64`
   - `GOOGLE_TOKEN_BASE64`
4. Modify `auth.js` to check env vars first:
   ```js
   if (process.env.GOOGLE_CREDENTIALS_BASE64) {
     credentials = JSON.parse(Buffer.from(process.env.GOOGLE_CREDENTIALS_BASE64, 'base64').toString());
   } else {
     credentials = JSON.parse(fs.readFileSync('credentials.json', 'utf8'));
   }

   if (process.env.GOOGLE_TOKEN_BASE64) {
     token = JSON.parse(Buffer.from(process.env.GOOGLE_TOKEN_BASE64, 'base64').toString());
   } else {
     token = JSON.parse(fs.readFileSync('token.json', 'utf8'));
   }
   ```

**Deploy steps:**
1. Push code to GitHub (`credentials.json` and `token.json` in `.gitignore`)
2. Railway → New Project → Deploy from GitHub repo
3. Add all env vars in Variables tab
4. Railway auto-detects Node.js via `package.json`, runs `npm start`
5. Railway assigns public URL: `https://wish-list-bot-production.up.railway.app`
6. Update iPhone Shortcut URL to Railway URL

**Optional `Procfile`:**
```
web: node server.js
```

---

## 7. ngrok for Local Testing

```bash
ngrok http 3000
# Outputs: https://abc123.ngrok-free.app → use this in iPhone Shortcut during dev
```

---

## 8. iPhone Shortcut Setup

1. Shortcuts app → New Shortcut → Add Action → "Get Contents of URL"
2. URL: `http://YOUR_IP:3000/add` (local) or Railway URL (prod)
3. Method: POST
4. Headers: `Content-Type: application/json`
5. Request Body: JSON → key `text`, value: Ask for Input (Text)
6. Optionally: Add "Show Result" action to display the server response

---

## 9. MCP Integration (for practice)

The user wants to practice MCPs. Two options:

**Option A — MCP server wrapping Sheets API (recommended for learning):**
Instead of calling googleapis directly in `sheetsClient.js`, expose it as an MCP server using `@modelcontextprotocol/sdk`. Claude receives the tools list and calls `append_wishlist_row` and `color_row` via tool use.

Architecture:
```
server.js → claudeParser.js (Claude parses + calls MCP tools) → MCP Server → googleapis
```

**Option B — Direct approach (simpler, use first):**
Build with direct googleapis calls first (all details above), then refactor `sheetsClient.js` into an MCP server as a follow-up learning exercise.

**Recommendation:** Start with direct approach — get a working baseline, then introduce MCP complexity.

---

## 10. All Gotchas & Common Failure Points

### Google Sheets API
- `sheetId` (integer, tab ID) ≠ `spreadsheetId` (string, URL) — never mix these up
- `valueInputOption: 'USER_ENTERED'` parses strings as dates/numbers/formulas — always use `'RAW'`
- `insertDataOption: 'OVERWRITE'` (default) can overwrite existing data — always use `'INSERT_ROWS'`
- `fields` mask in batchUpdate is not optional — omitting it resets ALL cell formatting
- RGB values are 0–1 floats, NOT 0–255 integers or hex strings

### OAuth
- Using `"web"` app type instead of `"Desktop app"` causes `redirect_uri_mismatch`
- Refresh token only sent once (first authorization) — if `token.json` is lost, re-run `node auth.js`
- Google OAuth in "Testing" mode expires refresh tokens after 7 days — re-auth or publish the app
- Railway has no persistent filesystem — MUST store tokens as env vars (base64 encoded)

### Claude API
- Access result via `response.content[0].text` (not `response.completion` from old SDK)
- Claude sometimes wraps JSON in markdown fences despite instructions — always strip before `JSON.parse`
- `max_tokens: 256` is sufficient; Sonnet is fast (~1-2s), Opus is overkill for parsing

### Express / Node
- Binding to `localhost` instead of `0.0.0.0` → unreachable from iPhone and Railway
- `express.json()` must be registered BEFORE route handlers
- All async route handlers need try/catch — unhandled rejections crash Node 18+

### Railway
- Always use `process.env.PORT || 3000` — Railway injects PORT automatically
- Fresh filesystem on each deploy — `token.json` written during deploy is lost on next deploy
- `/health` GET endpoint is needed for Railway's deployment health check

---

## 11. Implementation Order for Tomorrow

Execute in this exact sequence:

1. `package.json` → `npm install`
2. `.env.example` + `.env` + `.gitignore`
3. Google Cloud Console setup → download `credentials.json`
4. Create Google Sheet → get Spreadsheet ID → add to `.env`
5. `colorMap.js` — pure function, zero deps, trivial to verify
6. `auth.js` — implement + run `node auth.js` → generates `token.json`
7. `sheetsClient.js` — implement both functions; test with hardcoded row first
8. `claudeParser.js` — implement + quick test: `node -e "require('./claudeParser').parseWishlistItem('add airpods, I really want it').then(console.log)"`
9. `server.js` — wire everything together
10. End-to-end test with curl:
    ```bash
    curl -X POST http://localhost:3000/add \
      -H "Content-Type: application/json" \
      -d '{"text":"Add AirPods Pro, link is amazon.com/xyz, notes: noise cancelling, ship to NYC, I want it badly"}'
    ```
11. `README.md`
12. Railway deployment

---

## 12. curl Test Commands

```bash
# Test high priority (green)
curl -X POST http://localhost:3000/add \
  -H "Content-Type: application/json" \
  -d '{"text":"Add AirPods Pro, link is amazon.com/xyz, notes: noise cancelling, ship to NYC, I want it badly"}'

# Test medium priority (orange)
curl -X POST http://localhost:3000/add \
  -H "Content-Type: application/json" \
  -d '{"text":"Add a new coffee mug"}'

# Test low priority (red)
curl -X POST http://localhost:3000/add \
  -H "Content-Type: application/json" \
  -d '{"text":"Add some random book, not really that interested"}'

# Health check
curl http://localhost:3000/health
```
