const Anthropic = require('@anthropic-ai/sdk');

const anthropic = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY });

function buildPrompt(rawText) {
  return `You are a wishlist item parser. Extract structured information from the user's message.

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
"""`;
}

function validateParsed(obj) {
  if (!obj.item || typeof obj.item !== 'string') {
    throw new Error('Claude returned JSON without a valid "item" field');
  }
  obj.link = obj.link || 'N/A';
  obj.notes = obj.notes || 'N/A';
  obj.location = obj.location || 'NYC';
  const validPriorities = ['high', 'medium', 'low'];
  if (!validPriorities.includes(obj.priority)) obj.priority = 'medium';
  return obj;
}

async function parseWishlistItem(rawText) {
  if (!rawText || !rawText.trim()) {
    throw new Error('rawText is empty');
  }

  const response = await anthropic.messages.create({
    model: 'claude-sonnet-4-6',
    max_tokens: 256,
    messages: [{ role: 'user', content: buildPrompt(rawText) }],
  });

  const content = response.content[0]?.text;
  if (!content) throw new Error('Claude returned an empty response');

  // Strip markdown fences in case Claude wraps the JSON anyway
  const cleaned = content.replace(/```json\n?|```/g, '').trim();

  let parsed;
  try {
    parsed = JSON.parse(cleaned);
  } catch {
    throw new Error(`Claude returned non-JSON: ${cleaned.slice(0, 200)}`);
  }

  return validateParsed(parsed);
}

module.exports = { parseWishlistItem };
