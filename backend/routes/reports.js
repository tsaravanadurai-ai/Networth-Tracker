const express = require('express');
const { getDb } = require('../db');
const { authenticateToken } = require('../middleware/auth');

const router = express.Router();
router.use(authenticateToken);

function isDebtCategory(category) {
  return category.toLowerCase().includes('loan') || category.toLowerCase().includes('debt');
}

function isHousingLoan(category) {
  const c = category.toLowerCase();
  return c.includes('home loan') || c.includes('housing loan') || c.includes('house loan');
}

function isRealEstate(category) {
  const c = category.toLowerCase();
  return c.includes('real estate') || c.includes('property');
}

// Net the outstanding housing loan into the Real Estate value for a month's
// class map (keys -> { invested, currentValue, isDebt }). The housing loan is
// then removed as its own class so net worth is not reduced twice.
function applyHousingLoanToRealEstate(classes) {
  let housing = 0;
  Object.entries(classes).forEach(([c, d]) => { if (isHousingLoan(c)) housing += Math.abs(d.currentValue); });
  if (housing <= 0) return;
  const reKey = Object.keys(classes).find(c => isRealEstate(c));
  if (!reKey) return; // keep the loan as debt if there is no real estate to offset
  classes[reKey].currentValue -= housing;
  Object.keys(classes).forEach(c => { if (isHousingLoan(c)) delete classes[c]; });
}

function getMonthName(month) {
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  return months[month - 1] || '';
}

router.get('/summary/:year/:month', async (req, res) => {
  try {
    const { year, month } = req.params;
    const db = getDb();

    const membersResult = await db.execute('SELECT * FROM family_members');
    const members = membersResult.rows;

    const summary = [];
    for (const member of members) {
      const entriesResult = await db.execute({
        sql: 'SELECT * FROM monthly_entries WHERE family_member_id = ? AND year = ? AND month = ?',
        args: [member.id, year, month]
      });
      const entries = entriesResult.rows;

      let totalInvested = 0, totalCurrentValue = 0, totalDebt = 0;
      const categoryBreakdown = {};

      entries.forEach(entry => {
        if (!categoryBreakdown[entry.category]) {
          categoryBreakdown[entry.category] = { invested: 0, currentValue: 0, isDebt: false, entries: [] };
        }
        if (isDebtCategory(entry.category)) {
          categoryBreakdown[entry.category].isDebt = true;
          const debtVal = Math.abs(entry.current_value);
          categoryBreakdown[entry.category].currentValue += debtVal;
          totalDebt += debtVal;
        } else {
          categoryBreakdown[entry.category].invested += entry.invested_amount;
          categoryBreakdown[entry.category].currentValue += entry.current_value;
          totalInvested += entry.invested_amount;
          totalCurrentValue += entry.current_value;
        }
        categoryBreakdown[entry.category].entries.push(entry);
      });

      // Get gold savings for this member
      const memberGold = await db.execute({
        sql: 'SELECT COALESCE(SUM(grams), 0) as totalGrams, COALESCE(SUM(purchase_amount), 0) as totalPurchase FROM gold_savings WHERE family_member_id = ?',
        args: [member.id]
      });
      const goldGrams = memberGold.rows[0].totalGrams || 0;
      const goldPurchaseValue = memberGold.rows[0].totalPurchase || 0;

      // Get share holdings for this member (for selected month)
      const memberShares = await db.execute({
        sql: 'SELECT COALESCE(SUM(invested), 0) as sharesInvested, COALESCE(SUM(current_value), 0) as sharesCurrent FROM share_holdings WHERE family_member_id = ? AND year = ? AND month = ?',
        args: [member.id, year, month]
      });
      const sharesInvested = memberShares.rows[0].sharesInvested || 0;
      const sharesCurrent = memberShares.rows[0].sharesCurrent || 0;

      const totalInterest = totalCurrentValue - totalInvested;
      const netWorth = totalCurrentValue - totalDebt;
      const interestPercentage = totalInvested > 0 ? parseFloat(((totalInterest / totalInvested) * 100).toFixed(2)) : 0;

      summary.push({
        member, totalInvested, totalCurrentValue, totalInterest, totalDebt, netWorth, interestPercentage,
        categoryBreakdown, entryCount: entries.length, goldGrams, goldPurchaseValue, sharesInvested, sharesCurrent
      });
    }

    const consolidated = {
      totalInvested: summary.reduce((sum, s) => sum + s.totalInvested, 0),
      totalCurrentValue: summary.reduce((sum, s) => sum + s.totalCurrentValue, 0),
      totalInterest: summary.reduce((sum, s) => sum + s.totalInterest, 0),
      totalDebt: summary.reduce((sum, s) => sum + s.totalDebt, 0),
      netWorth: summary.reduce((sum, s) => sum + s.netWorth, 0),
    };
    consolidated.interestPercentage = consolidated.totalInvested > 0
      ? parseFloat(((consolidated.totalInterest / consolidated.totalInvested) * 100).toFixed(2)) : 0;

    const bankReserves = await db.execute('SELECT COALESCE(SUM(amount), 0) as total FROM bank_reserves');
    const debtGiven = await db.execute("SELECT COALESCE(SUM(amount), 0) as total FROM debt_given WHERE status = 'pending'");

    // Calculate gold savings value
    const goldSavings = await db.execute('SELECT COALESCE(SUM(grams), 0) as totalGrams, COALESCE(SUM(purchase_amount), 0) as totalPurchase FROM gold_savings');
    const totalGoldGrams = goldSavings.rows[0].totalGrams || 0;
    const totalGoldPurchase = goldSavings.rows[0].totalPurchase || 0;

    // Get gold price for the selected month (or latest available)
    let goldPriceResult = await db.execute({ sql: 'SELECT price_per_gram FROM gold_prices WHERE year = ? AND month = ? LIMIT 1', args: [year, month] });
    if (goldPriceResult.rows.length === 0) {
      goldPriceResult = await db.execute('SELECT price_per_gram FROM gold_prices ORDER BY year DESC, month DESC LIMIT 1');
    }
    const goldPricePerGram = goldPriceResult.rows.length > 0 ? goldPriceResult.rows[0].price_per_gram : 0;
    const goldCurrentValue = totalGoldGrams * goldPricePerGram;

    consolidated.bankReserve = bankReserves.rows[0].total;
    consolidated.debtGiven = debtGiven.rows[0].total;
    consolidated.goldGrams = totalGoldGrams;
    consolidated.goldPurchaseValue = totalGoldPurchase;
    consolidated.goldCurrentValue = goldCurrentValue;
    consolidated.goldPricePerGram = goldPricePerGram;
    // Share holdings totals for this month
    const shareHoldings = await db.execute({
      sql: 'SELECT COALESCE(SUM(invested), 0) as totalSharesInvested, COALESCE(SUM(current_value), 0) as totalSharesCurrent FROM share_holdings WHERE year = ? AND month = ?',
      args: [year, month]
    });
    consolidated.sharesInvested = shareHoldings.rows[0].totalSharesInvested || 0;
    consolidated.sharesCurrent = shareHoldings.rows[0].totalSharesCurrent || 0;
    consolidated.sharesPnl = consolidated.sharesCurrent - consolidated.sharesInvested;

    consolidated.totalNetWorth = consolidated.netWorth + bankReserves.rows[0].total + debtGiven.rows[0].total + goldCurrentValue;

    res.json({ summary, consolidated, month: parseInt(month), year: parseInt(year) });
  } catch (err) {
    console.error('Summary error:', err);
    res.status(500).json({ error: err.message });
  }
});

router.get('/trend/:memberId', async (req, res) => {
  try {
    const { memberId } = req.params;
    const db = getDb();

    const result = await db.execute({
      sql: `SELECT year, month, category, SUM(invested_amount) as total_invested, SUM(current_value) as total_current_value
            FROM monthly_entries WHERE family_member_id = ? GROUP BY year, month, category ORDER BY year ASC, month ASC`,
      args: [memberId]
    });

    const monthMap = {};
    result.rows.forEach(e => {
      const key = `${e.year}-${e.month}`;
      if (!monthMap[key]) monthMap[key] = { year: e.year, month: e.month, invested: 0, currentValue: 0, debt: 0 };
      if (isDebtCategory(e.category)) {
        monthMap[key].debt += Math.abs(e.total_current_value);
      } else {
        monthMap[key].invested += e.total_invested;
        monthMap[key].currentValue += e.total_current_value;
      }
    });

    const trend = Object.values(monthMap)
      .sort((a, b) => a.year !== b.year ? a.year - b.year : a.month - b.month)
      .map(e => ({
        year: e.year, month: e.month, label: `${getMonthName(e.month)} ${e.year}`,
        invested: e.invested, currentValue: e.currentValue,
        interest: e.currentValue - e.invested, debt: e.debt, netWorth: e.currentValue - e.debt
      }));

    res.json(trend);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.get('/trend-all', async (req, res) => {
  try {
    const db = getDb();
    const membersResult = await db.execute('SELECT * FROM family_members');
    const members = membersResult.rows;

    const allTrends = {};
    for (const member of members) {
      const result = await db.execute({
        sql: `SELECT year, month, category, SUM(invested_amount) as total_invested, SUM(current_value) as total_current_value
              FROM monthly_entries WHERE family_member_id = ? GROUP BY year, month, category ORDER BY year ASC, month ASC`,
        args: [member.id]
      });

      const monthMap = {};
      result.rows.forEach(e => {
        const key = `${e.year}-${e.month}`;
        if (!monthMap[key]) monthMap[key] = { year: e.year, month: e.month, invested: 0, currentValue: 0, debt: 0 };
        if (isDebtCategory(e.category)) {
          monthMap[key].debt += Math.abs(e.total_current_value);
        } else {
          monthMap[key].invested += e.total_invested;
          monthMap[key].currentValue += e.total_current_value;
        }
      });

      allTrends[member.id] = Object.values(monthMap)
        .sort((a, b) => a.year !== b.year ? a.year - b.year : a.month - b.month)
        .map(e => ({
          year: e.year, month: e.month, label: `${getMonthName(e.month)} ${e.year}`,
          invested: e.invested, currentValue: e.currentValue,
          interest: e.currentValue - e.invested, debt: e.debt, netWorth: e.currentValue - e.debt
        }));
    }

    const consolidatedMap = {};
    Object.values(allTrends).forEach(memberTrend => {
      memberTrend.forEach(entry => {
        const key = `${entry.year}-${entry.month}`;
        if (!consolidatedMap[key]) {
          consolidatedMap[key] = { year: entry.year, month: entry.month, label: entry.label, invested: 0, currentValue: 0, interest: 0, debt: 0, netWorth: 0 };
        }
        consolidatedMap[key].invested += entry.invested;
        consolidatedMap[key].currentValue += entry.currentValue;
        consolidatedMap[key].interest += entry.interest;
        consolidatedMap[key].debt += entry.debt;
        consolidatedMap[key].netWorth += entry.netWorth;
      });
    });

    const consolidated = Object.values(consolidatedMap).sort((a, b) => a.year !== b.year ? a.year - b.year : a.month - b.month);

    // Add gold savings value to each month in consolidated trend
    const goldEntries = (await db.execute('SELECT family_member_id, grams, purchase_amount, purchase_month, purchase_year FROM gold_savings')).rows;
    const goldPrices = (await db.execute('SELECT year, month, price_per_gram FROM gold_prices ORDER BY year, month')).rows;

    const goldPriceMap = {};
    goldPrices.forEach(p => { goldPriceMap[`${p.year}-${p.month}`] = p.price_per_gram; });
    const getGoldPrice = (year, month) => {
      if (goldPriceMap[`${year}-${month}`]) return goldPriceMap[`${year}-${month}`];
      let latest = 0;
      for (const p of goldPrices) {
        if (p.year < year || (p.year === year && p.month <= month)) latest = p.price_per_gram;
      }
      return latest;
    };

    consolidated.forEach(row => {
      let goldGrams = 0, goldPurchaseValue = 0;
      goldEntries.forEach(g => {
        if (g.purchase_year < row.year || (g.purchase_year === row.year && g.purchase_month <= row.month)) {
          goldGrams += g.grams;
          goldPurchaseValue += g.purchase_amount;
        }
      });
      const goldCurrentValue = goldGrams * getGoldPrice(row.year, row.month);
      row.invested += goldPurchaseValue;
      row.currentValue += goldCurrentValue;
      row.interest = row.currentValue - row.invested;
      row.netWorth = row.currentValue - row.debt;
    });

    for (const member of members) {
      const memberGold = goldEntries.filter(g => g.family_member_id === member.id);
      if (memberGold.length === 0) continue;
      const memberTrend = allTrends[member.id] || [];
      memberTrend.forEach(row => {
        let goldGrams = 0, goldPurchaseValue = 0;
        memberGold.forEach(g => {
          if (g.purchase_year < row.year || (g.purchase_year === row.year && g.purchase_month <= row.month)) {
            goldGrams += g.grams;
            goldPurchaseValue += g.purchase_amount;
          }
        });
        const goldCurrentValue = goldGrams * getGoldPrice(row.year, row.month);
        row.invested += goldPurchaseValue;
        row.currentValue += goldCurrentValue;
        row.interest = row.currentValue - row.invested;
        row.netWorth = row.currentValue - row.debt;
      });
    }

    // Share holdings data kept separate — not added to net worth trends
    // Shares are tracked independently in the Shares page

    res.json({ members, trends: allTrends, consolidated });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ============ ASSET CLASS MONTH-OVER-MONTH TREND ============
// Returns, for every month that has data, the value of each asset class
// (monthly_entries categories + Gold), so the client can show MoM changes.
router.get('/asset-class-trend', async (req, res) => {
  try {
    const db = getDb();

    // Categories from monthly_entries, aggregated across all members per month
    const entries = (await db.execute(
      `SELECT year, month, category,
              SUM(invested_amount) as invested,
              SUM(current_value) as currentValue
       FROM monthly_entries
       GROUP BY year, month, category
       ORDER BY year ASC, month ASC`
    )).rows;

    const monthMap = {}; // key `${year}-${month}` -> { year, month, classes: {} }
    const ensure = (year, month) => {
      const key = `${year}-${month}`;
      if (!monthMap[key]) monthMap[key] = { year, month, label: `${getMonthName(month)} ${year}`, classes: {} };
      return monthMap[key];
    };

    entries.forEach(e => {
      const row = ensure(e.year, e.month);
      const isDebt = isDebtCategory(e.category);
      if (!row.classes[e.category]) row.classes[e.category] = { invested: 0, currentValue: 0, isDebt };
      if (isDebt) {
        row.classes[e.category].currentValue += Math.abs(e.currentValue);
      } else {
        row.classes[e.category].invested += e.invested;
        row.classes[e.category].currentValue += e.currentValue;
      }
    });

    // Gold: cumulative grams up to each month, valued at that month's price
    const goldEntries = (await db.execute('SELECT grams, purchase_amount, purchase_month, purchase_year FROM gold_savings')).rows;
    const goldPrices = (await db.execute('SELECT year, month, price_per_gram FROM gold_prices ORDER BY year, month')).rows;
    const goldPriceMap = {};
    goldPrices.forEach(p => { goldPriceMap[`${p.year}-${p.month}`] = p.price_per_gram; });
    const getGoldPrice = (year, month) => {
      if (goldPriceMap[`${year}-${month}`]) return goldPriceMap[`${year}-${month}`];
      let latest = 0;
      for (const p of goldPrices) {
        if (p.year < year || (p.year === year && p.month <= month)) latest = p.price_per_gram;
      }
      return latest;
    };

    if (goldEntries.length > 0) {
      Object.values(monthMap).forEach(row => {
        let grams = 0, purchase = 0;
        goldEntries.forEach(g => {
          if (g.purchase_year < row.year || (g.purchase_year === row.year && g.purchase_month <= row.month)) {
            grams += g.grams; purchase += g.purchase_amount;
          }
        });
        if (grams > 0) {
          row.classes['Gold'] = { invested: purchase, currentValue: grams * getGoldPrice(row.year, row.month), isDebt: false };
        }
      });
    }

    // Fold the outstanding housing loan into Real Estate for each month
    Object.values(monthMap).forEach(row => applyHousingLoanToRealEstate(row.classes));

    const months = Object.values(monthMap).sort((a, b) => a.year !== b.year ? a.year - b.year : a.month - b.month);

    // Stable list of all asset classes seen, assets first then debt
    const classSet = {};
    months.forEach(m => Object.entries(m.classes).forEach(([c, d]) => { classSet[c] = d.isDebt; }));
    const assetClasses = Object.keys(classSet).sort((a, b) => (classSet[a] === classSet[b]) ? a.localeCompare(b) : (classSet[a] ? 1 : -1));

    res.json({ months, assetClasses, isDebt: classSet });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.get('/available-months', async (req, res) => {
  try {
    const db = getDb();
    const result = await db.execute('SELECT DISTINCT year, month FROM monthly_entries ORDER BY year DESC, month DESC');
    res.json(result.rows);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;
