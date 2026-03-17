const { google } = require('googleapis');
const { getPriorityColor } = require('./colorMap');

async function appendRow(auth, spreadsheetId, rowData) {
  const sheets = google.sheets({ version: 'v4', auth });

  const response = await sheets.spreadsheets.values.append({
    spreadsheetId,
    range: 'Sheet1!A:D',
    valueInputOption: 'RAW',
    insertDataOption: 'INSERT_ROWS',
    requestBody: { values: [rowData] },
  });

  const updatedRange = response.data.updates?.updatedRange;
  if (!updatedRange) {
    throw new Error(`Unexpected Sheets API response: ${JSON.stringify(response.data)}`);
  }

  // updatedRange looks like "Sheet1!A5:D5" — extract 1-based row number
  const rowNumber = parseInt(updatedRange.split('!')[1].match(/\d+/)[0], 10);
  if (isNaN(rowNumber)) {
    throw new Error(`Could not parse row number from updatedRange: ${updatedRange}`);
  }

  return { updatedRange, rowIndex: rowNumber - 1 }; // rowIndex is 0-based for batchUpdate
}

async function colorRow(auth, spreadsheetId, rowIndex, priority) {
  const sheets = google.sheets({ version: 'v4', auth });
  const color = getPriorityColor(priority);

  await sheets.spreadsheets.batchUpdate({
    spreadsheetId,
    requestBody: {
      requests: [
        {
          repeatCell: {
            range: {
              sheetId: 0,              // integer tab ID — 0 = first tab
              startRowIndex: rowIndex, // 0-based, inclusive
              endRowIndex: rowIndex + 1,
              startColumnIndex: 0,     // column A
              endColumnIndex: 4,       // column E exclusive → covers A–D
            },
            cell: {
              userEnteredFormat: {
                backgroundColor: color,
              },
            },
            fields: 'userEnteredFormat.backgroundColor', // only touch background, preserve other formatting
          },
        },
      ],
    },
  });
}

module.exports = { appendRow, colorRow };
