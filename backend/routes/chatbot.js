const express = require('express');
const { getDb } = require('../db');
const { authenticateToken } = require('../middleware/auth');

const router = express.Router();
router.use(authenticateToken);

const GEMINI_MODEL = 'gemini-3.5-flash'; // current free Flash model
const MONTHS = ['', 'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December'];

function isDebtCategory(category) {
  return category.toLowerCase().includes('loan') || category.toLowerCase().includes('debt');
}

// Indian-style currency, e.g. ₹1,23,45,678
function inr(n) {
  const neg = n < 0;
  let s = Math.round(Math.abs(n)).toString();
  let last3 = s.slice(-3);
  let rest = s.slice(0, -3);
  if (rest) last3 = ',' + last3;
  rest = rest.replace(/\B(?=(\d{2})+(?!\d))/g, ',');
  return (neg ? '-₹' : '₹') + rest + last3;
}

// Build the same consolidated figures the dashboard shows, for a given month.
async function buildFinancials(db, year, month) {
  const members = (await db.execute('SELECT * FROM family_members')).rows;
  const perMember = {};
  const categoryTotals = {}; // category -> current value (assets positive, debts as magnitude under isDebt)
  let totalInvested = 0, totalCurrentValue = 0, totalDebt = 0;

  for (const member of members) {
    const entries = (await db.execute({
      sql: 'SELECT * FROM monthly_entries WHERE family_member_id = ? AND year = ? AND month = ?',
      args: [member.id, year, month],
    })).rows;
    let mInvested = 0, mCurrent = 0, mDebt = 0;
    entries.forEach(e => {
      if (!categoryTotals[e.category]) categoryTotals[e.category] = { value: 0, isDebt: isDebtCategory(e.category) };
      if (isDebtCategory(e.category)) {
        const d = Math.abs(e.current_value);
        mDebt += d; totalDebt += d; categoryTotals[e.category].value += d;
      } else {
        mInvested += e.invested_amount; mCurrent += e.current_value;
        totalInvested += e.invested_amount; totalCurrentValue += e.current_value;
        categoryTotals[e.category].value += e.current_value;
      }
    });
    perMember[member.name.toLowerCase()] = {
      name: member.name, invested: mInvested, current: mCurrent, debt: mDebt, netWorth: mCurrent - mDebt,
    };
  }

  const bankReserve = (await db.execute('SELECT COALESCE(SUM(amount),0) as t FROM bank_reserves')).rows[0].t || 0;
  const debtGiven = (await db.execute("SELECT COALESCE(SUM(amount),0) as t FROM debt_given WHERE status = 'pending'")).rows[0].t || 0;

  const gold = (await db.execute('SELECT COALESCE(SUM(grams),0) as g, COALESCE(SUM(purchase_amount),0) as p FROM gold_savings')).rows[0];
  const goldGrams = gold.g || 0, goldPurchase = gold.p || 0;
  let priceRow = (await db.execute({ sql: 'SELECT price_per_gram FROM gold_prices WHERE year = ? AND month = ? LIMIT 1', args: [year, month] })).rows;
  if (priceRow.length === 0) priceRow = (await db.execute('SELECT price_per_gram FROM gold_prices ORDER BY year DESC, month DESC LIMIT 1')).rows;
  const goldPrice = priceRow.length ? priceRow[0].price_per_gram : 0;
  const goldValue = goldGrams * goldPrice;

  const sh = (await db.execute({
    sql: 'SELECT COALESCE(SUM(invested),0) as i, COALESCE(SUM(current_value),0) as c FROM share_holdings WHERE year = ? AND month = ?',
    args: [year, month],
  })).rows[0];

  const netWorth = totalCurrentValue - totalDebt;
  const totalNetWorth = netWorth + bankReserve + debtGiven + goldValue;

  return {
    year, month, label: `${MONTHS[month]} ${year}`,
    totalInvested, totalCurrentValue, totalDebt, netWorth, totalNetWorth,
    bankReserve, debtGiven, goldGrams, goldPurchase, goldValue, goldPrice,
    sharesInvested: sh.i || 0, sharesCurrent: sh.c || 0,
    categoryTotals, perMember, members: members.map(m => m.name),
  };
}

async function latestMonth(db) {
  const r = (await db.execute('SELECT year, month FROM monthly_entries ORDER BY year DESC, month DESC LIMIT 1')).rows;
  if (r.length === 0) return null;
  return { year: r[0].year, month: r[0].month };
}

// Find an asset category named in the question (matched against real categories).
function matchCategory(q, categoryTotals) {
  const cats = Object.keys(categoryTotals);
  // direct name match
  let found = cats.find(c => q.includes(c.toLowerCase()));
  if (found) return found;
  // common aliases
  const aliases = {
    'mutual fund': 'Mutual Fund', 'mf': 'Mutual Fund', 'ppf': 'PPF', 'pf': 'PF', 'nps': 'NPS',
    'lic': 'LIC', 'insurance': 'LIC', 'bond': 'Bonds', 'rd': 'RD', 'recurring': 'RD',
    'real estate': 'Real Estate', 'property': 'Real Estate', 'fd': 'Fixed Deposit', 'fixed deposit': 'Fixed Deposit',
  };
  for (const [k, v] of Object.entries(aliases)) {
    if (q.includes(k) && cats.includes(v)) return v;
  }
  return null;
}

function answer(q, f) {
  // Documents
  if (/\bdocuments?\b|\bfile\b|\bcertificate\b|\bpolicy\b|\bpapers?\b/.test(q)) return null; // handled separately (async)

  // Help
  if (/\b(help|what can you|how do you|commands?|examples?)\b/.test(q)) {
    return [
      'I can answer questions about your family finances and documents. Try:',
      '• "What is my total net worth?"',
      '• "How much gold do we have?"',
      '• "What is the value of mutual funds / PPF / NPS / shares?"',
      '• "How much debt do we have?" or "How much have we lent out?"',
      '• "What is Iswarya\'s net worth?"',
      '• "How much have we invested?" / "What are our returns?"',
      '• "Show my documents" or "Do I have an insurance document?"',
    ].join('\n');
  }

  // Member-specific net worth
  const memberHit = Object.values(f.perMember).find(m => q.includes(m.name.toLowerCase()));
  if (memberHit && /\b(net worth|worth|networth|total|how much|value)\b/.test(q)) {
    return `${memberHit.name}'s net worth (as of ${f.label}) is ${inr(memberHit.netWorth)} — ${inr(memberHit.current)} in assets` +
      (memberHit.debt > 0 ? ` minus ${inr(memberHit.debt)} in debt.` : '.');
  }

  // Gold
  if (/\bgold\b/.test(q)) {
    return `You hold ${f.goldGrams.toFixed(2)} g of gold, currently worth ${inr(f.goldValue)} (at ${inr(f.goldPrice)}/g). Purchase value was ${inr(f.goldPurchase)}.`;
  }

  // Shares / stocks / equity
  if (/\b(shares?|stocks?|equity|equities)\b/.test(q)) {
    const pnl = f.sharesCurrent - f.sharesInvested;
    return `Share holdings (as of ${f.label}) are worth ${inr(f.sharesCurrent)}, invested ${inr(f.sharesInvested)} — ${pnl >= 0 ? 'gain' : 'loss'} of ${inr(Math.abs(pnl))}.`;
  }

  // Bank / cash
  if (/\b(bank|cash|reserve|savings account|liquid)\b/.test(q)) {
    return `Bank reserves total ${inr(f.bankReserve)}.`;
  }

  // Money lent out / receivable
  if (/\b(lent|lend|given|receivable|owed to|loan given)\b/.test(q)) {
    return `Money lent out (pending) totals ${inr(f.debtGiven)}.`;
  }

  // Debt / liabilities owed
  if (/\b(debt|loan|liabilit|owe)\b/.test(q)) {
    const debts = Object.entries(f.categoryTotals).filter(([, v]) => v.isDebt);
    const list = debts.length ? ' (' + debts.map(([c, v]) => `${c}: ${inr(v.value)}`).join(', ') + ')' : '';
    return `Total outstanding debt is ${inr(f.totalDebt)}${list}.`;
  }

  // Invested amount
  if (/\b(invest|invested|investment|cost|principal)\b/.test(q)) {
    const gain = f.totalCurrentValue - f.totalInvested;
    return `Total invested is ${inr(f.totalInvested)}, now worth ${inr(f.totalCurrentValue)} — ${gain >= 0 ? 'gain' : 'loss'} of ${inr(Math.abs(gain))}.`;
  }

  // Returns / gain / profit
  if (/\b(return|gain|profit|growth|appreciat|performance)\b/.test(q)) {
    const gain = f.totalCurrentValue - f.totalInvested;
    const pct = f.totalInvested > 0 ? (gain / f.totalInvested * 100).toFixed(1) : '0';
    return `Overall ${gain >= 0 ? 'gain' : 'loss'} is ${inr(Math.abs(gain))} (${pct}%) on ${inr(f.totalInvested)} invested.`;
  }

  // Members list
  if (/\b(members?|who|family|people)\b/.test(q)) {
    return `Family members tracked: ${f.members.join(', ')}.`;
  }

  // Specific asset class
  const cat = matchCategory(q, f.categoryTotals);
  if (cat) {
    return `${cat} is currently valued at ${inr(f.categoryTotals[cat].value)} (as of ${f.label}).`;
  }

  // Net worth / total (broad — keep late so specific asset words win first)
  if (/\b(net worth|networth|worth|total|overall|how much|summary|everything)\b/.test(q)) {
    return [
      `Total net worth (as of ${f.label}) is ${inr(f.totalNetWorth)}.`,
      `Breakdown: investments ${inr(f.totalCurrentValue)}, gold ${inr(f.goldValue)}, bank ${inr(f.bankReserve)}, lent out ${inr(f.debtGiven)}, minus debt ${inr(f.totalDebt)}.`,
    ].join('\n');
  }

  return null;
}

// Search documents by title, category, file name and extracted content.
// explicit=true → the user clearly asked about documents (give feedback even on no match).
// explicit=false → used as a fallback; returns null unless there's a real content hit.
// Common words that shouldn't drive a document search (otherwise "are", "how"
// etc. match filler text everywhere and return the wrong passage).
const STOP = new Set(['do', 'i', 'have', 'has', 'had', 'a', 'an', 'the', 'any', 'show', 'me', 'my', 'our', 'us', 'we',
  'document', 'documents', 'file', 'files', 'stored', 'is', 'am', 'are', 'was', 'were', 'be', 'been', 'being',
  'there', 'their', 'for', 'of', 'please', 'find', 'got', 'get', 'where', 'what', 'whats', 'number', 'numbers',
  'details', 'detail', 'about', 'in', 'into', 'on', 'at', 'read', 'tell', 'told', 'does', 'did', 'say', 'said',
  'to', 'and', 'or', 'can', 'could', 'would', 'should', 'you', 'your', 'yours', 'it', 'its', 'this', 'that', 'these',
  'those', 'how', 'when', 'who', 'whom', 'why', 'which', 'will', 'with', 'from', 'by', 'as', 'if', 'so', 'than',
  'then', 'also', 'much', 'many', 'lot', 'per', 'all', 'some', 'may', 'might', 'must', 'shall', 'our']);

// Find the smallest span of text that contains the most query terms (the
// tightest cluster), so an adjacent phrase like "booking charges" beats two
// words that merely co-occur far apart. Returns {lo, hi} or null.
function bestClusterRange(text, terms) {
  if (!text || terms.length === 0) return null;
  const lower = text.toLowerCase();
  const present = [...new Set(terms)].filter(t => lower.includes(t));
  if (present.length === 0) return null;
  const tIndex = new Map(present.map((t, i) => [t, i]));

  const occ = [];
  for (const t of present) {
    let i = lower.indexOf(t);
    while (i >= 0 && occ.length < 8000) { occ.push({ pos: i, end: i + t.length, ti: tIndex.get(t) }); i = lower.indexOf(t, i + 1); }
  }
  occ.sort((a, b) => a.pos - b.pos);

  const need = present.length;
  const cnt = new Array(need).fill(0);
  let have = 0, left = 0, best = null;
  for (let right = 0; right < occ.length; right++) {
    if (cnt[occ[right].ti]++ === 0) have++;
    while (have === need) {
      const lo = occ[left].pos, hi = occ[right].end, span = hi - lo;
      if (!best || span < best.span) best = { lo, hi, span };
      if (--cnt[occ[left].ti] === 0) have--;
      left++;
    }
  }
  if (!best) best = { lo: occ[0].pos, hi: occ[0].end };
  return best;
}

// A short quoted snippet around the best cluster (used when no AI key is set).
function bestSnippet(text, terms) {
  const r = bestClusterRange(text, terms);
  if (!r) return '';
  const start = Math.max(0, r.lo - 70);
  const end = Math.min(text.length, r.hi + 110);
  return (start > 0 ? '…' : '') + text.slice(start, end).trim() + (end < text.length ? '…' : '');
}

// A larger chunk around the best cluster, to feed the AI as context.
function relevantChunk(text, terms, size = 1400) {
  if (!text) return '';
  if (text.length <= size) return text;
  const r = bestClusterRange(text, terms);
  const center = r ? Math.floor((r.lo + r.hi) / 2) : 0;
  let start = Math.max(0, center - Math.floor(size / 2));
  let end = Math.min(text.length, start + size);
  start = Math.max(0, end - size);
  return (start > 0 ? '…' : '') + text.slice(start, end).trim() + (end < text.length ? '…' : '');
}

// Pull the most relevant document passages for a question, to show or to feed the AI.
async function retrievePassages(db, q, limit = 3) {
  const docs = (await db.execute('SELECT title, category, file_name, content_text FROM documents ORDER BY created_at DESC')).rows;
  const terms = q.replace(/[^a-z0-9 ]/g, ' ').split(/\s+/).filter(w => w.length > 2 && !STOP.has(w));
  if (terms.length === 0) return { docs, terms, passages: [] };
  const scored = docs.map(d => {
    const content = (d.content_text || '').toLowerCase();
    const meta = (d.title + ' ' + (d.category || '') + ' ' + d.file_name).toLowerCase();
    const contentHits = terms.filter(t => content.includes(t)).length;
    const metaHits = terms.filter(t => meta.includes(t)).length;
    return { d, score: contentHits * 2 + metaHits, contentHits };
  }).filter(x => x.score > 0).sort((a, b) => b.score - a.score).slice(0, limit);
  const passages = scored.map(x => ({
    title: x.d.title, category: x.d.category,
    snippet: x.contentHits ? bestSnippet(x.d.content_text, terms) : '',
    chunk: x.contentHits ? relevantChunk(x.d.content_text, terms) : '',
  }));
  return { docs, terms, passages, scored };
}

// Ask Google Gemini to answer using only the supplied document excerpts.
// Returns the answer text, or null on any failure (caller falls back).
async function askGemini(question, passages) {
  const key = process.env.GEMINI_API_KEY;
  if (!key) return null;
  const model = process.env.GEMINI_MODEL || GEMINI_MODEL;
  const context = passages.filter(p => p.chunk).map(p => `[${p.title}${p.category ? ' — ' + p.category : ''}]\n${p.chunk}`).join('\n\n');
  if (!context) return null;
  const prompt = `You are a helpful assistant inside a family's personal app. Answer the user's question using ONLY the document excerpts below. Be concise and direct — give the specific answer, not a summary of the whole document. Use ₹ for rupee amounts. If the answer is not in the excerpts, say you couldn't find it in the stored documents.\n\nQuestion: ${question}\n\nDocument excerpts:\n${context}`;
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 25000);
    // Flash is a "thinking" model and its reasoning on a full document prompt
    // can take 30s+. For a simple extract-the-answer task that's unnecessary, so
    // we disable thinking (thinkingBudget: 0) to keep responses fast.
    const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${key}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        contents: [{ parts: [{ text: prompt }] }],
        generationConfig: { temperature: 0.2, maxOutputTokens: 800, thinkingConfig: { thinkingBudget: 0 } },
      }),
      signal: controller.signal,
    });
    clearTimeout(timer);
    if (!res.ok) return null;
    const data = await res.json();
    const parts = data.candidates && data.candidates[0] && data.candidates[0].content && data.candidates[0].content.parts;
    const text = Array.isArray(parts) ? parts.map(p => p.text || '').join('').trim() : '';
    return text || null;
  } catch (e) {
    return null;
  }
}

// Build the shared instruction + context prompt for either provider.
function buildPrompt(question, passages) {
  const context = passages.filter(p => p.chunk).map(p => `[${p.title}${p.category ? ' — ' + p.category : ''}]\n${p.chunk}`).join('\n\n');
  if (!context) return null;
  return {
    system: 'You are a helpful assistant inside a family\'s personal app. Answer the user\'s question using ONLY the document excerpts provided. Be concise and direct — give the specific answer, not a summary of the whole document. Use ₹ for rupee amounts. If the answer is not in the excerpts, say you couldn\'t find it in the stored documents.',
    user: `Question: ${question}\n\nDocument excerpts:\n${context}`,
  };
}

// Groq — OpenAI-compatible, very fast. Returns answer text or null on failure.
async function askGroq(question, passages) {
  const key = process.env.GROQ_API_KEY;
  if (!key) return null;
  const p = buildPrompt(question, passages);
  if (!p) return null;
  const model = process.env.GROQ_MODEL || 'llama-3.3-70b-versatile';
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 20000);
    const res = await fetch('https://api.groq.com/openai/v1/chat/completions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${key}` },
      body: JSON.stringify({
        model,
        messages: [{ role: 'system', content: p.system }, { role: 'user', content: p.user }],
        temperature: 0.2, max_tokens: 600,
      }),
      signal: controller.signal,
    });
    clearTimeout(timer);
    if (!res.ok) return null;
    const data = await res.json();
    const text = data.choices && data.choices[0] && data.choices[0].message && (data.choices[0].message.content || '').trim();
    return text || null;
  } catch (e) {
    return null;
  }
}

// Which AI provider is active (Groq preferred — it's much faster).
function aiProvider() {
  if (process.env.GROQ_API_KEY) return 'groq';
  if (process.env.GEMINI_API_KEY) return 'gemini';
  return null;
}

// Dispatch to whichever provider is configured.
async function askAI(question, passages) {
  const p = aiProvider();
  if (p === 'groq') return askGroq(question, passages);
  if (p === 'gemini') return askGemini(question, passages);
  return null;
}

async function searchDocuments(db, q, explicit) {
  const docs = (await db.execute('SELECT title, category, file_name, content_text FROM documents ORDER BY created_at DESC')).rows;
  if (docs.length === 0) return explicit ? 'No documents are stored yet. Upload them in the Documents tab.' : null;
  const terms = q.replace(/[^a-z0-9 ]/g, ' ').split(/\s+/).filter(w => w.length > 2 && !STOP.has(w));

  if (terms.length === 0) {
    if (!explicit) return null;
    return `You have ${docs.length} document${docs.length > 1 ? 's' : ''} stored: ${docs.slice(0, 15).map(d => d.title).join(', ')}${docs.length > 15 ? '…' : ''}.`;
  }

  const matches = docs.map(d => {
    const content = (d.content_text || '').toLowerCase();
    const meta = (d.title + ' ' + (d.category || '') + ' ' + d.file_name).toLowerCase();
    const contentHits = terms.filter(t => content.includes(t)).length;
    const metaHits = terms.filter(t => meta.includes(t)).length;
    return { d, score: contentHits * 2 + metaHits, snippet: contentHits ? bestSnippet(d.content_text, terms) : '' };
  }).filter(x => x.score > 0).sort((a, b) => b.score - a.score);

  if (matches.length === 0) {
    if (!explicit) return null;
    return `No documents match that. You have ${docs.length} stored: ${docs.slice(0, 10).map(d => d.title).join(', ')}${docs.length > 10 ? '…' : ''}.`;
  }
  // As a silent fallback, only answer when we actually found text inside a document.
  if (!explicit && !matches.some(x => x.snippet)) return null;
  const list = matches.slice(0, 10).map(x =>
    `• ${x.d.title}${x.d.category ? ` (${x.d.category})` : ''}` + (x.snippet ? `\n   “${x.snippet}”` : '')
  ).join('\n');
  return `${matches.length} document${matches.length > 1 ? 's' : ''} found:\n${list}\n\nOpen the Documents tab to view or download them.`;
}

// Answer a document question: try the AI (if a key is set and we have relevant
// text), otherwise fall back to the rule-based snippet search.
async function documentAnswer(db, q, explicit) {
  const { passages } = await retrievePassages(db, q, 3);
  if (passages.some(p => p.chunk)) {
    const ai = await askAI(q, passages);
    if (ai) {
      const titles = [...new Set(passages.filter(p => p.chunk).map(p => p.title))].join(', ');
      return ai + `\n\n(from your documents: ${titles})`;
    }
  }
  return searchDocuments(db, q, explicit);
}

// Whether AI answers are enabled (a Gemini key is configured).
router.get('/status', (req, res) => {
  const provider = aiProvider();
  res.json({ aiEnabled: !!provider, provider: provider || 'none' });
});

// Diagnostic: times the active provider with a trivial prompt. Never returns the key.
router.get('/ai-test', async (req, res) => {
  const provider = aiProvider();
  if (!provider) return res.json({ ok: false, reason: 'no AI key set' });
  const out = { provider, build: 'diag5' };
  const t0 = Date.now();
  try {
    if (provider === 'groq') {
      const model = process.env.GROQ_MODEL || 'llama-3.3-70b-versatile';
      out.model = model;
      // list available models so we can pick a valid one
      try {
        const lr = await fetch('https://api.groq.com/openai/v1/models', { headers: { 'Authorization': `Bearer ${process.env.GROQ_API_KEY}` } });
        if (lr.ok) { const ld = await lr.json(); out.models = (ld.data || []).map(m => m.id).filter(id => !/whisper|tts|guard|vision|prompt/i.test(id)); }
      } catch (e) {}
      const gr = await fetch('https://api.groq.com/openai/v1/chat/completions', {
        method: 'POST', headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${process.env.GROQ_API_KEY}` },
        body: JSON.stringify({ model, messages: [{ role: 'user', content: 'In one short sentence, what is 2+2?' }], max_tokens: 50 }),
      });
      out.ms = Date.now() - t0;
      const d = await gr.json();
      out.status = gr.status;
      out.text = (d.choices && d.choices[0] && d.choices[0].message && d.choices[0].message.content || '').slice(0, 120);
      out.err = d.error && (d.error.message || JSON.stringify(d.error)).slice(0, 200);
    } else {
      const model = process.env.GEMINI_MODEL || GEMINI_MODEL;
      out.model = model;
      const gr = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${process.env.GEMINI_API_KEY}`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ contents: [{ parts: [{ text: 'In one short sentence, what is 2+2?' }] }], generationConfig: { maxOutputTokens: 800, thinkingConfig: { thinkingBudget: 0 } } }),
      });
      out.ms = Date.now() - t0;
      const d = await gr.json();
      out.status = gr.status;
      const c = d.candidates && d.candidates[0];
      const parts = c && c.content && c.content.parts;
      out.text = (Array.isArray(parts) ? parts.map(p => p.text || '').join('') : '').slice(0, 120);
      out.err = d.error && d.error.message && d.error.message.slice(0, 200);
    }
  } catch (e) { out.exception = e.message; }
  res.json(out);
});

router.post('/ask', async (req, res) => {
  try {
    const question = (req.body.question || '').toString().trim();
    if (!question) return res.status(400).json({ error: 'Ask a question' });
    const q = question.toLowerCase();
    const db = getDb();

    const lm = await latestMonth(db);
    if (!lm) return res.json({ answer: "I don't have any financial entries yet. Add some monthly data and I can answer questions about it." });
    const f = await buildFinancials(db, lm.year, lm.month);

    // If the question clearly mentions documents, search them (with feedback).
    if (/\bdocuments?\b|\bfile\b|\bcertificate\b|\bpolicy\b|\bpapers?\b/.test(q)) {
      return res.json({ answer: await documentAnswer(db, q, true) });
    }

    const a = answer(q, f);
    if (a) return res.json({ answer: a });

    // Fallback: maybe the question is about something inside a document.
    const docAns = await documentAnswer(db, q, false);
    if (docAns) return res.json({ answer: docAns });

    return res.json({
      answer: "I'm not sure about that one. I can answer questions about net worth, gold, shares, mutual funds, PPF, NPS, debt, bank reserves, each member, and your stored documents, including text inside them. Ask \"help\" to see examples.",
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;
