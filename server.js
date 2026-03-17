require('dotenv').config();

const express = require('express');
const { getAuthClient } = require('./auth');
const { parseWishlistItem } = require('./claudeParser');
const { appendRow, colorRow } = require('./sheetsClient');

// Fail fast on missing env vars
const REQUIRED_ENV = ['ANTHROPIC_API_KEY', 'SPREADSHEET_ID'];
for (const key of REQUIRED_ENV) {
  if (!process.env[key]) {
    console.error(`Missing required environment variable: ${key}`);
    process.exit(1);
  }
}

const app = express();
const SPREADSHEET_ID = process.env.SPREADSHEET_ID;
const PORT = process.env.PORT || 3000;

app.use(express.json());
app.use(express.urlencoded({ extended: true }));
app.use(express.text());

// Initialize auth once at startup
let authClient = null;
getAuthClient()
  .then((client) => {
    authClient = client;
    console.log('Google auth initialized.');
  })
  .catch((err) => {
    console.error('Auth initialization failed:', err.message);
    process.exit(1);
  });

app.get('/health', (req, res) => {
  res.json({ status: 'ok' });
});

app.post('/add', async (req, res) => {
  if (!authClient) {
    return res.status(503).json({ error: 'Server not ready, try again in a moment' });
  }

  // Normalize body — handle JSON, urlencoded, or plain text
  let text;
  if (typeof req.body === 'string') {
    text = req.body;
  } else {
    text = req.body?.text;
  }

  if (!text || !text.trim()) {
    return res.status(400).json({ error: "Missing 'text' field in request body" });
  }

  try {
    // 1. Parse with Claude
    const parsed = await parseWishlistItem(text.trim());
    const { item, link, notes, location, priority } = parsed;

    console.log(`Parsed: ${JSON.stringify(parsed)}`);

    // 2. Append row to Google Sheet
    const { rowIndex } = await appendRow(authClient, SPREADSHEET_ID, [item, link, notes, location]);

    // 3. Color the row based on priority
    try {
      await colorRow(authClient, SPREADSHEET_ID, rowIndex, priority);
    } catch (colorErr) {
      console.warn(`Row appended but coloring failed: ${colorErr.message}`);
    }

    return res.json({
      success: true,
      item,
      priority,
      row: rowIndex + 1, // 1-based for human readability
    });
  } catch (err) {
    console.error('Error:', err.message);
    return res.status(500).json({ error: err.message });
  }
});

app.listen(PORT, '0.0.0.0', () => {
  console.log(`Wishlist Bot listening on port ${PORT}`);
});
