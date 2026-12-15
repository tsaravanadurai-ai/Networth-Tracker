const express = require('express');
const { getDb } = require('../db');
const { authenticateToken } = require('../middleware/auth');

const router = express.Router();
router.use(authenticateToken);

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
async function searchDocuments(db, q, explicit) {
  const docs = (await db.execute('SELECT title, category, file_name, content_text FROM documents ORDER BY created_at DESC')).rows;
  if (docs.length === 0) return explicit ? 'No documents are stored yet. Upload them in the Documents tab.' : null;
  const stop = new Set(['do', 'i', 'have', 'a', 'an', 'the', 'any', 'show', 'me', 'my', 'our', 'document', 'documents',
    'file', 'files', 'stored', 'is', 'there', 'for', 'of', 'please', 'find', 'get', 'where', 'what', 'whats', 'number',
    'details', 'detail', 'about', 'in', 'on', 'read', 'tell', 'does', 'say', 'to', 'and', 'can', 'you', 'it']);
  const terms = q.replace(/[^a-z0-9 ]/g, ' ').split(/\s+/).filter(w => w.length > 2 && !stop.has(w));

  const snippetFor = (text, ts) => {
    if (!text) return '';
    const lower = text.toLowerCase();
    for (const t of ts) {
      const i = lower.indexOf(t);
      if (i >= 0) {
        const start = Math.max(0, i - 60), end = Math.min(text.length, i + t.length + 80);
        return (start > 0 ? '…' : '') + text.slice(start, end).trim() + (end < text.length ? '…' : '');
      }
    }
    return '';
  };

  if (terms.length === 0) {
    if (!explicit) return null;
    return `You have ${docs.length} document${docs.length > 1 ? 's' : ''} stored: ${docs.slice(0, 15).map(d => d.title).join(', ')}${docs.length > 15 ? '…' : ''}.`;
  }

  const matches = docs.map(d => {
    const hay = (d.title + ' ' + (d.category || '') + ' ' + d.file_name + ' ' + (d.content_text || '')).toLowerCase();
    const hit = terms.some(t => hay.includes(t));
    const inContent = terms.some(t => (d.content_text || '').toLowerCase().includes(t));
    return { d, hit, snippet: inContent ? snippetFor(d.content_text, terms) : '' };
  }).filter(x => x.hit);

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
      return res.json({ answer: await searchDocuments(db, q, true) });
    }

    const a = answer(q, f);
    if (a) return res.json({ answer: a });

    // Fallback: maybe the question is about something inside a document.
    const docAnswer = await searchDocuments(db, q, false);
    if (docAnswer) return res.json({ answer: docAnswer });

    return res.json({
      answer: "I'm not sure about that one. I can answer questions about net worth, gold, shares, mutual funds, PPF, NPS, debt, bank reserves, each member, and your stored documents, including text inside them. Ask \"help\" to see examples.",
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;
