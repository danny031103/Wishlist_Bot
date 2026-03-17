const fs = require('fs');
const path = require('path');
const readline = require('readline');
const { google } = require('googleapis');

const SCOPES = ['https://www.googleapis.com/auth/spreadsheets'];
const TOKEN_PATH = path.join(__dirname, 'token.json');
const CREDENTIALS_PATH = path.join(__dirname, 'credentials.json');

function loadCredentials() {
  if (process.env.GOOGLE_CREDENTIALS_BASE64) {
    return JSON.parse(Buffer.from(process.env.GOOGLE_CREDENTIALS_BASE64, 'base64').toString());
  }
  if (!fs.existsSync(CREDENTIALS_PATH)) {
    throw new Error('credentials.json not found. Download it from Google Cloud Console (OAuth 2.0 Desktop App).');
  }
  return JSON.parse(fs.readFileSync(CREDENTIALS_PATH, 'utf8'));
}

function loadToken() {
  if (process.env.GOOGLE_TOKEN_BASE64) {
    return JSON.parse(Buffer.from(process.env.GOOGLE_TOKEN_BASE64, 'base64').toString());
  }
  if (!fs.existsSync(TOKEN_PATH)) {
    throw new Error('token.json not found. Run: node auth.js');
  }
  try {
    return JSON.parse(fs.readFileSync(TOKEN_PATH, 'utf8'));
  } catch {
    fs.unlinkSync(TOKEN_PATH);
    throw new Error('token.json was corrupted and has been deleted. Run: node auth.js');
  }
}

function buildOAuth2Client(credentials) {
  const { client_id, client_secret, redirect_uris } = credentials.installed || credentials.web;
  if (!credentials.installed) {
    throw new Error('credentials.json must be a Desktop app OAuth client (key should be "installed", not "web").');
  }
  return new google.auth.OAuth2(client_id, client_secret, redirect_uris[0]);
}

async function getAuthClient() {
  const credentials = loadCredentials();
  const oauth2Client = buildOAuth2Client(credentials);
  const token = loadToken();
  oauth2Client.setCredentials(token);

  // Auto-save refreshed tokens to disk (no-op on Railway where TOKEN_PATH is read-only)
  oauth2Client.on('tokens', (tokens) => {
    try {
      const existing = fs.existsSync(TOKEN_PATH)
        ? JSON.parse(fs.readFileSync(TOKEN_PATH, 'utf8'))
        : {};
      fs.writeFileSync(TOKEN_PATH, JSON.stringify({ ...existing, ...tokens }));
    } catch {
      // On Railway, filesystem is read-only — silently ignore
    }
  });

  return oauth2Client;
}

// Run directly: node auth.js
async function main() {
  const credentials = loadCredentials();
  const oauth2Client = buildOAuth2Client(credentials);

  const authUrl = oauth2Client.generateAuthUrl({
    access_type: 'offline',
    scope: SCOPES,
  });

  console.log('\nOpen this URL in your browser:\n');
  console.log(authUrl);
  console.log();

  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  const code = await new Promise((resolve) => {
    rl.question('Paste the code from that page here: ', (answer) => {
      rl.close();
      resolve(answer.trim());
    });
  });

  try {
    const { tokens } = await oauth2Client.getToken(code);
    fs.writeFileSync(TOKEN_PATH, JSON.stringify(tokens, null, 2));
    console.log('\nAuth successful! token.json saved.\n');
  } catch (err) {
    console.error('\nFailed to exchange code:', err.message);
    console.error('Make sure you pasted the full code and try again.\n');
    process.exit(1);
  }
}

if (require.main === module) {
  main();
}

module.exports = { getAuthClient };
