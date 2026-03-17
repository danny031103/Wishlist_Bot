// Google Sheets API uses RGB floats 0-1, NOT hex strings or 0-255 integers
const COLOR_MAP = {
  high:   { red: 0, green: 1,   blue: 0 }, // #00FF00 green
  medium: { red: 1, green: 0.6, blue: 0 }, // #FF9900 orange
  low:    { red: 1, green: 0,   blue: 0 }, // #FF0000 red
};

function getPriorityColor(priority) {
  return COLOR_MAP[priority] ?? COLOR_MAP['medium'];
}

module.exports = { getPriorityColor };
