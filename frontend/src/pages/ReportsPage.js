import React, { useState, useEffect } from 'react';
import { Chart as ChartJS, CategoryScale, LinearScale, PointElement, LineElement, BarElement, ArcElement, Title, Tooltip, Legend, Filler } from 'chart.js';
import { Line, Doughnut, Bar } from 'react-chartjs-2';
import api from '../utils/api';
import { formatCurrency, MONTHS, getCurrentMonth, getCurrentYear } from '../utils/helpers';

ChartJS.register(CategoryScale, LinearScale, PointElement, LineElement, BarElement, ArcElement, Title, Tooltip, Legend, Filler);

const DEBT_CATEGORIES = ['Personal Loan (Debt)', 'Home Loan (Debt)', 'Car Loan (Debt)', 'Other Loan (Debt)'];

function isDebtCategory(cat) {
  return DEBT_CATEGORIES.includes(cat) || cat.toLowerCase().includes('loan') || cat.toLowerCase().includes('debt');
}

function isHousingLoan(cat) {
  const c = cat.toLowerCase();
  return c.includes('home loan') || c.includes('housing loan') || c.includes('house loan');
}

function isRealEstate(cat) {
  const c = cat.toLowerCase();
  return c.includes('real estate') || c.includes('property');
}

function ReportsPage() {
  const [trendData, setTrendData] = useState(null);
  const [assetTrend, setAssetTrend] = useState(null);
  const [month, setMonth] = useState(getCurrentMonth());
  const [year, setYear] = useState(getCurrentYear());
  const [summary, setSummary] = useState(null);
  const [activeTab, setActiveTab] = useState('trend');
  const [loading, setLoading] = useState(true);
  const [targetCrore, setTargetCrore] = useState(10);
  const [targetYears, setTargetYears] = useState(5);

  useEffect(() => {
    fetchAllData();
  }, []);

  useEffect(() => {
    fetchSummary();
  }, [month, year]);

  const fetchAllData = async () => {
    setLoading(true);
    try {
      const [trendRes, assetRes] = await Promise.all([
        api.get('/reports/trend-all'),
        api.get('/reports/asset-class-trend'),
      ]);
      setTrendData(trendRes.data);
      setAssetTrend(assetRes.data);
    } catch (err) {
      console.error(err);
    } finally {
      setLoading(false);
    }
  };

  const fetchSummary = async () => {
    try {
      const res = await api.get(`/reports/summary/${year}/${month}`);
      setSummary(res.data);
    } catch (err) {
      console.error(err);
    }
  };

  if (loading) return <div className="empty-state"><p>Loading reports...</p></div>;

  // ============ TREND & GROWTH DATA ============
  const consolidated = trendData?.consolidated || [];

  const consolidatedChartData = consolidated.length > 0 ? {
    labels: consolidated.map(t => t.label),
    datasets: [
      {
        label: 'Invested',
        data: consolidated.map(t => t.invested),
        borderColor: 'rgba(79, 70, 229, 1)',
        backgroundColor: 'rgba(79, 70, 229, 0.1)',
        fill: true,
        tension: 0.4,
      },
      {
        label: 'Net Worth',
        data: consolidated.map(t => t.netWorth || t.currentValue),
        borderColor: 'rgba(16, 185, 129, 1)',
        backgroundColor: 'rgba(16, 185, 129, 0.1)',
        fill: true,
        tension: 0.4,
      }
    ]
  } : null;

  // Calculate MoM and YoY growth
  const growthData = consolidated.map((row, i) => {
    const nw = row.netWorth || row.currentValue;
    const prevNw = i > 0 ? (consolidated[i - 1].netWorth || consolidated[i - 1].currentValue) : null;
    const yoyNw = i >= 12 ? (consolidated[i - 12].netWorth || consolidated[i - 12].currentValue) : null;
    return {
      label: row.label,
      netWorth: nw,
      currentValue: row.currentValue,
      invested: row.invested,
      interest: row.interest,
      debt: row.debt || 0,
      momGrowth: prevNw && prevNw > 0 ? ((nw - prevNw) / prevNw) * 100 : null,
      yoyGrowth: yoyNw && yoyNw > 0 ? ((nw - yoyNw) / yoyNw) * 100 : null,
    };
  });

  const momChartData = {
    labels: growthData.filter(g => g.momGrowth !== null).map(g => g.label),
    datasets: [{
      label: 'MoM Growth %',
      data: growthData.filter(g => g.momGrowth !== null).map(g => g.momGrowth),
      borderColor: 'rgba(79, 70, 229, 1)',
      backgroundColor: 'rgba(79, 70, 229, 0.1)',
      fill: true,
      tension: 0.4,
      pointRadius: 2,
    }]
  };

  const yoyChartData = {
    labels: growthData.filter(g => g.yoyGrowth !== null).map(g => g.label),
    datasets: [{
      label: 'YoY Growth %',
      data: growthData.filter(g => g.yoyGrowth !== null).map(g => g.yoyGrowth),
      borderColor: 'rgba(16, 185, 129, 1)',
      backgroundColor: 'rgba(16, 185, 129, 0.1)',
      fill: true,
      tension: 0.4,
      pointRadius: 2,
    }]
  };

  const pctChartOptions = {
    responsive: true,
    maintainAspectRatio: false,
    plugins: { legend: { display: false } },
    scales: {
      y: { ticks: { callback: (v) => v.toFixed(0) + '%' } },
      x: { ticks: { maxRotation: 45, font: { size: 10 } } }
    }
  };

  // ============ INCOME PROJECTOR DATA ============
  const targetAmount = targetCrore * 10000000; // 1 Crore = 1,00,00,000
  const currentNetWorth = consolidated.length > 0 ? (consolidated[consolidated.length - 1].netWorth || consolidated[consolidated.length - 1].currentValue) : 0;
  const actualYoyGrowth = growthData.length > 0 ? growthData[growthData.length - 1].yoyGrowth : null;

  const growthRates = [25, 30, 35, 40, 45, 50];

  const getTargetDate = (current, target, annualRate) => {
    if (current <= 0 || target <= current) return { date: 'Already reached!', months: 0 };
    const monthlyRate = Math.pow(1 + annualRate / 100, 1 / 12) - 1;
    const months = Math.ceil(Math.log(target / current) / Math.log(1 + monthlyRate));
    if (months > 60) return { date: 'Beyond 5 years', months: months };
    const targetDate = new Date();
    targetDate.setMonth(targetDate.getMonth() + months);
    const monthNames = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    return { date: `${monthNames[targetDate.getMonth()]} ${targetDate.getFullYear()}`, months };
  };

  const targetTableData = growthRates.map(rate => {
    const result = getTargetDate(currentNetWorth, targetAmount, rate);
    return { rate, ...result };
  });

  // 5-year projection data
  const projectionMonths = 60;
  const projectionColors = ['#4F46E5', '#EC4899', '#10B981', '#F59E0B', '#8B5CF6', '#EF4444'];
  const projectionLabels = [];
  const now = new Date();
  for (let i = 0; i <= projectionMonths; i++) {
    const d = new Date(now.getFullYear(), now.getMonth() + i, 1);
    const monthNames = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    if (i === 0 || d.getMonth() % 3 === 0) {
      projectionLabels.push(`${monthNames[d.getMonth()]} ${d.getFullYear()}`);
    } else {
      projectionLabels.push('');
    }
  }

  const projectionAllLabels = [];
  for (let i = 0; i <= projectionMonths; i++) {
    const d = new Date(now.getFullYear(), now.getMonth() + i, 1);
    const monthNames = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    projectionAllLabels.push(`${monthNames[d.getMonth()]} ${d.getFullYear()}`);
  }

  const projectionDatasets = growthRates.map((rate, idx) => {
    const monthlyRate = Math.pow(1 + rate / 100, 1 / 12) - 1;
    const values = [];
    for (let i = 0; i <= projectionMonths; i++) {
      values.push(currentNetWorth * Math.pow(1 + monthlyRate, i));
    }
    return {
      label: `${rate}%`,
      data: values,
      borderColor: projectionColors[idx],
      backgroundColor: 'transparent',
      tension: 0.4,
      pointRadius: 0,
      borderWidth: 2,
    };
  });

  // Add target line
  projectionDatasets.push({
    label: `${targetCrore} Crore Target`,
    data: Array(projectionMonths + 1).fill(targetAmount),
    borderColor: '#EF4444',
    borderDash: [5, 5],
    backgroundColor: 'transparent',
    pointRadius: 0,
    borderWidth: 2,
  });

  const projectionChartData = {
    labels: projectionAllLabels,
    datasets: projectionDatasets
  };

  const projectionChartOptions = {
    responsive: true,
    maintainAspectRatio: false,
    plugins: {
      legend: { position: 'top' },
      tooltip: {
        callbacks: {
          label: (ctx) => {
            const val = ctx.raw;
            if (val >= 10000000) return `${ctx.dataset.label}: ₹${(val / 10000000).toFixed(2)}Cr`;
            return `${ctx.dataset.label}: ₹${(val / 100000).toFixed(2)}L`;
          }
        }
      }
    },
    scales: {
      y: {
        ticks: {
          callback: (value) => {
            if (value >= 10000000) return '₹' + (value / 10000000).toFixed(1) + 'Cr';
            return '₹' + (value / 100000).toFixed(1) + 'L';
          }
        }
      },
      x: {
        ticks: {
          maxRotation: 45,
          font: { size: 10 },
          callback: function (val, index) {
            const label = this.getLabelForValue(val);
            // Show every 3rd month
            return index % 3 === 0 ? label : '';
          }
        }
      }
    }
  };

  // Monthly projection table (first 12 months)
  const projectionTableData = [];
  for (let i = 0; i <= 60; i++) {
    const d = new Date(now.getFullYear(), now.getMonth() + i, 1);
    const monthNames = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    const row = { label: `${monthNames[d.getMonth()]} ${d.getFullYear()}`, values: {} };
    growthRates.forEach(rate => {
      const monthlyRate = Math.pow(1 + rate / 100, 1 / 12) - 1;
      row.values[rate] = currentNetWorth * Math.pow(1 + monthlyRate, i);
    });
    projectionTableData.push(row);
  }

  // ============ MEMBER COMPARISON ============
  const memberColors = {
    1: { border: '#4F46E5', bg: 'rgba(79, 70, 229, 0.1)' },
    2: { border: '#EC4899', bg: 'rgba(236, 72, 153, 0.1)' },
    3: { border: '#10B981', bg: 'rgba(16, 185, 129, 0.1)' },
    4: { border: '#F59E0B', bg: 'rgba(245, 158, 11, 0.1)' },
    5: { border: '#8B5CF6', bg: 'rgba(139, 92, 246, 0.1)' },
  };

  const allLabels = consolidated.map(t => t.label);
  const memberComparisonData = trendData?.members ? {
    labels: allLabels,
    datasets: trendData.members.map(member => {
      const memberTrend = trendData.trends[member.id] || [];
      if (memberTrend.length === 0) return null;
      const dataPoints = allLabels.map(label => {
        const entry = memberTrend.find(t => t.label === label);
        return entry ? (entry.netWorth || entry.currentValue) : null;
      });
      return {
        label: member.name,
        data: dataPoints,
        borderColor: memberColors[member.id]?.border || '#666',
        backgroundColor: memberColors[member.id]?.bg || 'rgba(0,0,0,0.1)',
        tension: 0.4,
        spanGaps: false,
      };
    }).filter(Boolean)
  } : null;

  const chartOptions = {
    responsive: true,
    maintainAspectRatio: false,
    plugins: { legend: { position: 'top' } },
    scales: {
      y: {
        beginAtZero: true,
        ticks: { callback: (value) => '₹' + (value / 100000).toFixed(1) + 'L' }
      }
    }
  };

  // ============ ASSET CLASS ============
  const assetClassData = summary ? (() => {
    const classMap = {};
    summary.summary.forEach(({ member, categoryBreakdown }) => {
      Object.entries(categoryBreakdown).forEach(([cat, data]) => {
        if (!classMap[cat]) classMap[cat] = { invested: 0, currentValue: 0, isDebt: data.isDebt };
        if (data.isDebt) {
          classMap[cat].currentValue += data.currentValue;
        } else {
          classMap[cat].invested += data.invested;
          classMap[cat].currentValue += data.currentValue;
        }
      });
    });
    if (summary.consolidated.goldGrams > 0) {
      classMap['Gold'] = {
        invested: summary.consolidated.goldPurchaseValue || 0,
        currentValue: summary.consolidated.goldCurrentValue || 0,
        isDebt: false
      };
    }
    // Reduce Real Estate by the outstanding housing loan, then drop the loan as
    // its own line so net worth is not reduced twice.
    const housingTotal = Object.keys(classMap)
      .filter(c => isHousingLoan(c))
      .reduce((sum, c) => sum + Math.abs(classMap[c].currentValue), 0);
    const reKey = Object.keys(classMap).find(c => isRealEstate(c));
    if (housingTotal > 0 && reKey) {
      classMap[reKey].currentValue -= housingTotal;
      Object.keys(classMap).forEach(c => { if (isHousingLoan(c)) delete classMap[c]; });
    }
    return classMap;
  })() : null;

  // Unique color per asset class, consistent across every chart and table below.
  // Curated to be mutually distinct: only one green, with black and grey used so
  // similar hues aren't repeated. Assigned by sorted class name, so a class keeps
  // its color regardless of sort order in any given view.
  const ASSET_PALETTE = [
    '#E6194B', // crimson
    '#F58231', // orange
    '#FFD700', // gold / yellow
    '#3CB44B', // green (only one)
    '#42D4F4', // cyan
    '#4363D8', // blue
    '#911EB4', // purple
    '#F032E6', // magenta
    '#9A6324', // brown
    '#000000', // black
    '#808080', // grey
    '#000075', // navy
    '#008080', // teal
    '#BFEF45', // lime (spare, if more classes appear)
    '#FABEBE', // light pink (spare)
    '#469990', // slate teal (spare)
  ];
  const hexToRgba = (hex, a) => {
    const n = parseInt(hex.slice(1), 16);
    return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${a})`;
  };
  const assetColorMap = (() => {
    const names = new Set();
    if (assetTrend && assetTrend.assetClasses) assetTrend.assetClasses.forEach(c => { if (!assetTrend.isDebt[c]) names.add(c); });
    if (assetClassData) Object.entries(assetClassData).forEach(([c, d]) => { if (!d.isDebt) names.add(c); });
    const list = Array.from(names).sort();
    const map = {};
    list.forEach((cat, i) => {
      const hex = ASSET_PALETTE[i % ASSET_PALETTE.length];
      map[cat] = { solid: hex, fill: hexToRgba(hex, 0.12) };
    });
    return map;
  })();
  const assetColor = (cat) => assetColorMap[cat] || { solid: '#9CA3AF', fill: 'rgba(156,163,175,0.12)' };

  const assetClassChartData = assetClassData ? (() => {
    const cats = Object.entries(assetClassData).filter(([_, d]) => !d.isDebt && d.currentValue > 0);
    return {
      labels: cats.map(([cat]) => cat),
      datasets: [{
        data: cats.map(([_, d]) => d.currentValue),
        backgroundColor: cats.map(([cat]) => assetColor(cat).solid),
        borderWidth: 2,
        borderColor: '#fff',
      }]
    };
  })() : null;

  // ============ ASSET CLASS MONTH-OVER-MONTH ============
  // Locate the selected month in the trend, and the month before it, to show MoM deltas.
  const assetMoM = (() => {
    if (!assetTrend || !assetTrend.months || assetTrend.months.length === 0) return null;
    const idx = assetTrend.months.findIndex(m => m.year === year && m.month === month);
    const curr = idx >= 0 ? assetTrend.months[idx] : assetTrend.months[assetTrend.months.length - 1];
    const prev = idx > 0 ? assetTrend.months[idx - 1]
               : (idx === -1 && assetTrend.months.length > 1 ? assetTrend.months[assetTrend.months.length - 2] : null);
    const classes = assetTrend.assetClasses.filter(c => !assetTrend.isDebt[c]);
    const rows = classes.map(cat => {
      const c = (curr && curr.classes[cat]) ? curr.classes[cat].currentValue : 0;
      const p = (prev && prev.classes[cat]) ? prev.classes[cat].currentValue : 0;
      return { cat, prev: p, curr: c, change: c - p, changePct: p > 0 ? ((c - p) / p) * 100 : null };
    }).filter(r => r.curr !== 0 || r.prev !== 0);
    const totalPrev = rows.reduce((s, r) => s + r.prev, 0);
    const totalCurr = rows.reduce((s, r) => s + r.curr, 0);
    rows.sort((a, b) => b.curr - a.curr);
    return { curr, prev, rows, totalPrev, totalCurr, totalChange: totalCurr - totalPrev,
             totalChangePct: totalPrev > 0 ? ((totalCurr - totalPrev) / totalPrev) * 100 : null };
  })();

  // Line chart: each asset class value across all months, series ordered by the
  // latest month's value (largest first) so the legend reads top-down.
  const assetTrendChartData = (assetTrend && assetTrend.months.length > 0) ? {
    labels: assetTrend.months.map(m => m.label),
    datasets: assetTrend.assetClasses
      .filter(c => !assetTrend.isDebt[c])
      .map(cat => {
        const last = assetTrend.months[assetTrend.months.length - 1];
        return { cat, latest: (last && last.classes[cat]) ? last.classes[cat].currentValue : 0 };
      })
      .sort((a, b) => b.latest - a.latest)
      .map(({ cat }) => ({
      label: cat,
      data: assetTrend.months.map(m => m.classes[cat] ? m.classes[cat].currentValue : 0),
      borderColor: assetColor(cat).solid,
      backgroundColor: assetColor(cat).solid,
      fill: false,
      borderWidth: 2.5,
      tension: 0.3,
      pointRadius: 1.5,
      pointHoverRadius: 4,
    }))
  } : null;

  // ============ RENDER ============
  return (
    <div>
      <div className="page-header">
        <h1>Reports & Analytics</h1>
        <p>Comprehensive view of family net worth trends and breakdowns</p>
      </div>

      <div className="tabs">
        <button className={`tab ${activeTab === 'trend' ? 'active' : ''}`} onClick={() => setActiveTab('trend')}>Trend & Growth</button>
        <button className={`tab ${activeTab === 'projector' ? 'active' : ''}`} onClick={() => setActiveTab('projector')}>Income Projector</button>
        <button className={`tab ${activeTab === 'comparison' ? 'active' : ''}`} onClick={() => setActiveTab('comparison')}>Member Comparison</button>
        <button className={`tab ${activeTab === 'assetclass' ? 'active' : ''}`} onClick={() => setActiveTab('assetclass')}>Asset Class Split</button>
        <button className={`tab ${activeTab === 'monthly' ? 'active' : ''}`} onClick={() => setActiveTab('monthly')}>Monthly Report</button>
      </div>

      {/* ============ TREND & GROWTH TAB ============ */}
      {activeTab === 'trend' && (
        <div>
          {consolidatedChartData && consolidatedChartData.labels.length > 0 ? (
            <>
              <div className="card" style={{ marginBottom: '2rem' }}>
                <div className="card-header"><h3>Family Net Worth Growth</h3></div>
                <div className="card-body">
                  <div className="chart-container" style={{ height: '400px' }}>
                    <Line data={consolidatedChartData} options={chartOptions} />
                  </div>
                </div>
              </div>

              <div className="grid-2" style={{ marginBottom: '2rem' }}>
                <div className="card">
                  <div className="card-header"><h3>Month-over-Month Growth %</h3></div>
                  <div className="card-body">
                    <div className="chart-container" style={{ height: '300px' }}>
                      <Line data={momChartData} options={pctChartOptions} />
                    </div>
                  </div>
                </div>
                <div className="card">
                  <div className="card-header"><h3>Year-over-Year Growth %</h3></div>
                  <div className="card-body">
                    <div className="chart-container" style={{ height: '300px' }}>
                      <Line data={yoyChartData} options={pctChartOptions} />
                    </div>
                  </div>
                </div>
              </div>

              <div className="card">
                <div className="card-header"><h3>Monthly Summary with Growth</h3></div>
                <div className="card-body">
                  <div className="table-container">
                    <table>
                      <thead>
                        <tr>
                          <th>Month</th>
                          <th style={{ textAlign: 'right' }}>Invested</th>
                          <th style={{ textAlign: 'right' }}>Interest</th>
                          <th style={{ textAlign: 'right' }}>Current Value</th>
                          {growthData.some(r => r.debt > 0) && <th style={{ textAlign: 'right' }}>Debt</th>}
                          <th style={{ textAlign: 'right' }}>Net Worth</th>
                          <th style={{ textAlign: 'right' }}>MoM</th>
                          <th style={{ textAlign: 'right' }}>YoY</th>
                        </tr>
                      </thead>
                      <tbody>
                        {[...growthData].reverse().map((row, i) => (
                          <tr key={i}>
                            <td style={{ fontWeight: i === 0 ? '700' : '400' }}>{row.label}</td>
                            <td style={{ textAlign: 'right' }} className="amount">{formatCurrency(row.invested)}</td>
                            <td style={{ textAlign: 'right' }} className={`amount ${row.interest >= 0 ? 'positive' : 'negative'}`}>{formatCurrency(row.interest)}</td>
                            <td style={{ textAlign: 'right' }} className="amount">{formatCurrency(row.currentValue)}</td>
                            {growthData.some(r => r.debt > 0) && (
                              <td style={{ textAlign: 'right', color: row.debt > 0 ? 'var(--danger)' : '' }}>
                                {row.debt > 0 ? `-${formatCurrency(row.debt)}` : '-'}
                              </td>
                            )}
                            <td style={{ textAlign: 'right', fontWeight: '600' }}>{formatCurrency(row.netWorth)}</td>
                            <td style={{ textAlign: 'right' }} className={`amount ${row.momGrowth !== null ? (row.momGrowth >= 0 ? 'positive' : 'negative') : ''}`}>
                              {row.momGrowth !== null ? `${row.momGrowth >= 0 ? '+' : ''}${row.momGrowth.toFixed(2)}%` : '-'}
                            </td>
                            <td style={{ textAlign: 'right' }} className={`amount ${row.yoyGrowth !== null ? (row.yoyGrowth >= 0 ? 'positive' : 'negative') : ''}`}>
                              {row.yoyGrowth !== null ? `${row.yoyGrowth >= 0 ? '+' : ''}${row.yoyGrowth.toFixed(2)}%` : '-'}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              </div>
            </>
          ) : (
            <div className="empty-state">
              <h3>No trend data available</h3>
              <p>Add entries for multiple months to see growth trends.</p>
            </div>
          )}
        </div>
      )}

      {/* ============ INCOME PROJECTOR TAB ============ */}
      {activeTab === 'projector' && (
        <div>
          <div className="stats-grid" style={{ marginBottom: '2rem' }}>
            <div className="stat-card" style={{ borderLeft: '4px solid var(--primary)' }}>
              <div className="stat-label">Current Net Worth</div>
              <div className="stat-value">{formatCurrency(currentNetWorth)}</div>
            </div>
            <div className="stat-card" style={{ borderLeft: '4px solid var(--primary)' }}>
              <div className="stat-label">Target</div>
              <div className="stat-value">{formatCurrency(targetAmount)}</div>
              <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', marginTop: '0.5rem' }}>
                <input
                  type="number"
                  value={targetCrore}
                  onChange={(e) => setTargetCrore(Number(e.target.value) || 1)}
                  min="1"
                  max="1000"
                  style={{ width: '70px', padding: '0.25rem 0.5rem', borderRadius: '6px', border: '1px solid var(--gray-200)', fontSize: '0.85rem' }}
                />
                <span style={{ fontSize: '0.85rem', color: 'var(--gray-500)' }}>Crore</span>
              </div>
            </div>
            <div className="stat-card" style={{ borderLeft: '4px solid var(--success)' }}>
              <div className="stat-label">Actual YOY Growth</div>
              <div className="stat-value" style={{ color: 'var(--success)' }}>
                {actualYoyGrowth !== null ? `${actualYoyGrowth.toFixed(1)}%` : 'N/A'}
              </div>
              {actualYoyGrowth !== null && currentNetWorth > 0 && (
                <div style={{ marginTop: '0.5rem', fontSize: '0.8rem', color: 'var(--gray-500)' }}>
                  {[1, 5, 10].map(y => {
                    const projected = currentNetWorth * Math.pow(1 + actualYoyGrowth / 100, y);
                    const label = projected >= 10000000 ? `₹${(projected / 10000000).toFixed(1)}Cr` : `₹${(projected / 100000).toFixed(1)}L`;
                    return <div key={y}>{y}yr: <strong>{label}</strong></div>;
                  })}
                </div>
              )}
            </div>
            <div className="stat-card" style={{ borderLeft: '4px solid #F59E0B' }}>
              <div className="stat-label">Required Annual Growth</div>
              <div className="stat-value" style={{ color: '#F59E0B' }}>
                {currentNetWorth > 0 && targetAmount > currentNetWorth
                  ? `${((Math.pow(targetAmount / currentNetWorth, 1 / targetYears) - 1) * 100).toFixed(1)}%`
                  : 'N/A'}
              </div>
              <div style={{ fontSize: '0.8rem', color: 'var(--gray-500)', marginBottom: '0.5rem' }}>
                to reach {targetCrore} Crore in
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                <input
                  type="number"
                  value={targetYears}
                  onChange={(e) => setTargetYears(Math.max(1, Number(e.target.value) || 1))}
                  min="1"
                  max="30"
                  style={{ width: '55px', padding: '0.25rem 0.5rem', borderRadius: '6px', border: '1px solid var(--gray-200)', fontSize: '0.85rem' }}
                />
                <span style={{ fontSize: '0.85rem', color: 'var(--gray-500)' }}>years</span>
              </div>
            </div>
          </div>

          <div className="card" style={{ marginBottom: '2rem' }}>
            <div className="card-header"><h3>Target {targetCrore} Crore - When will I reach?</h3></div>
            <div className="card-body">
              <div className="table-container">
                <table>
                  <thead>
                    <tr>
                      <th>Growth Rate</th>
                      <th>Target Date</th>
                      <th>Months Away</th>
                    </tr>
                  </thead>
                  <tbody>
                    {targetTableData.map(row => (
                      <tr key={row.rate}>
                        <td><strong>{row.rate}% annual</strong></td>
                        <td>{row.date}</td>
                        <td>{row.months > 60 ? '60+' : `${row.months} months`}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </div>

          <div className="card" style={{ marginBottom: '2rem' }}>
            <div className="card-header"><h3>5-Year Projection at Different Growth Rates</h3></div>
            <div className="card-body">
              <div className="chart-container" style={{ height: '450px' }}>
                <Line data={projectionChartData} options={projectionChartOptions} />
              </div>
              <p style={{ textAlign: 'center', fontSize: '0.85rem', color: 'var(--gray-500)', marginTop: '0.5rem' }}>
                Red line = {targetCrore} Crore target
              </p>
            </div>
          </div>

          <div className="card">
            <div className="card-header"><h3>Monthly Projection Table</h3></div>
            <div className="card-body">
              <div className="table-container">
                <table>
                  <thead>
                    <tr>
                      <th>Date</th>
                      {growthRates.map(r => <th key={r} style={{ textAlign: 'right' }}>{r}%</th>)}
                    </tr>
                  </thead>
                  <tbody>
                    {projectionTableData.map((row, i) => (
                      <tr key={i} style={i === 0 ? { fontWeight: '700' } : {}}>
                        <td style={i === 0 ? { fontWeight: '700', color: 'var(--primary)' } : {}}>{row.label}</td>
                        {growthRates.map(r => (
                          <td key={r} style={{ textAlign: 'right' }}>{formatCurrency(row.values[r])}</td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ============ MEMBER COMPARISON TAB ============ */}
      {activeTab === 'comparison' && (
        <div>
          {memberComparisonData && memberComparisonData.labels.length > 0 ? (
            <div className="card">
              <div className="card-header"><h3>Member Net Worth Comparison</h3></div>
              <div className="card-body">
                <p style={{ fontSize: '0.85rem', color: 'var(--gray-500)', marginBottom: '1rem' }}>
                  Each member's chart starts from their first investment month.
                </p>
                <div className="chart-container" style={{ height: '400px' }}>
                  <Line data={memberComparisonData} options={{
                    ...chartOptions,
                    plugins: {
                      ...chartOptions.plugins,
                      tooltip: {
                        callbacks: {
                          label: (ctx) => {
                            if (ctx.raw === null) return null;
                            return `${ctx.dataset.label}: ₹${(ctx.raw / 100000).toFixed(2)}L`;
                          }
                        }
                      }
                    }
                  }} />
                </div>
              </div>
            </div>
          ) : (
            <div className="empty-state">
              <h3>No comparison data available</h3>
              <p>Add entries for multiple months and members to see comparisons.</p>
            </div>
          )}
        </div>
      )}

      {/* ============ ASSET CLASS TAB ============ */}
      {activeTab === 'assetclass' && (
        <div>
          <div className="month-selector">
            <label>Month:</label>
            <select value={month} onChange={(e) => setMonth(Number(e.target.value))}>
              {MONTHS.map((m, i) => <option key={i} value={i + 1}>{m}</option>)}
            </select>
            <label>Year:</label>
            <input type="number" value={year} onChange={(e) => setYear(Number(e.target.value))} min="2020" max="2050" />
          </div>

          {assetMoM && assetMoM.rows.length > 0 && (
            <div className="card" style={{ marginBottom: '2rem' }}>
              <div className="card-header">
                <h3>Month-over-Month Change by Asset Class</h3>
                <span style={{ fontSize: '0.85rem', color: 'var(--gray-500)' }}>
                  {assetMoM.prev ? `${assetMoM.prev.label} → ${assetMoM.curr.label}` : `${assetMoM.curr.label} (no prior month)`}
                </span>
              </div>
              <div className="card-body">
                <div className="table-container">
                  <table>
                    <thead>
                      <tr>
                        <th>Asset Class</th>
                        <th style={{ textAlign: 'right' }}>{assetMoM.prev ? assetMoM.prev.label : 'Prev'}</th>
                        <th style={{ textAlign: 'right' }}>{assetMoM.curr.label}</th>
                        <th style={{ textAlign: 'right' }}>Change</th>
                        <th style={{ textAlign: 'right' }}>Change %</th>
                      </tr>
                    </thead>
                    <tbody>
                      {assetMoM.rows.map((r, i) => (
                        <tr key={r.cat}>
                          <td>
                            <span style={{ display: 'inline-block', width: '12px', height: '12px', borderRadius: '50%', backgroundColor: assetColor(r.cat).solid, marginRight: '0.5rem' }}></span>
                            {r.cat}
                          </td>
                          <td style={{ textAlign: 'right' }} className="amount">{formatCurrency(r.prev)}</td>
                          <td style={{ textAlign: 'right' }} className="amount">{formatCurrency(r.curr)}</td>
                          <td style={{ textAlign: 'right' }} className={`amount ${r.change >= 0 ? 'positive' : 'negative'}`}>{r.change >= 0 ? '+' : ''}{formatCurrency(r.change)}</td>
                          <td style={{ textAlign: 'right' }} className={`amount ${r.change >= 0 ? 'positive' : 'negative'}`}>{r.changePct === null ? '—' : (r.change >= 0 ? '+' : '') + r.changePct.toFixed(1) + '%'}</td>
                        </tr>
                      ))}
                      <tr style={{ fontWeight: '700', background: 'var(--gray-50)' }}>
                        <td>Total Assets</td>
                        <td style={{ textAlign: 'right' }} className="amount">{formatCurrency(assetMoM.totalPrev)}</td>
                        <td style={{ textAlign: 'right' }} className="amount">{formatCurrency(assetMoM.totalCurr)}</td>
                        <td style={{ textAlign: 'right' }} className={`amount ${assetMoM.totalChange >= 0 ? 'positive' : 'negative'}`}>{assetMoM.totalChange >= 0 ? '+' : ''}{formatCurrency(assetMoM.totalChange)}</td>
                        <td style={{ textAlign: 'right' }} className={`amount ${assetMoM.totalChange >= 0 ? 'positive' : 'negative'}`}>{assetMoM.totalChangePct === null ? '—' : (assetMoM.totalChange >= 0 ? '+' : '') + assetMoM.totalChangePct.toFixed(1) + '%'}</td>
                      </tr>
                    </tbody>
                  </table>
                </div>
                {assetTrendChartData && assetTrend.months.length > 1 && (
                  <div className="chart-container" style={{ height: '560px', marginTop: '1.5rem' }}>
                    <Line
                      data={assetTrendChartData}
                      options={{
                        responsive: true,
                        maintainAspectRatio: false,
                        interaction: { mode: 'index', intersect: false },
                        plugins: { legend: { position: 'bottom' } },
                        scales: { y: { beginAtZero: true, ticks: { callback: (v) => '₹' + (v / 100000).toFixed(1) + 'L' } } }
                      }}
                    />
                  </div>
                )}
              </div>
            </div>
          )}

          {assetClassData && Object.keys(assetClassData).length > 0 ? (
            <div>
              <div className="grid-2" style={{ marginBottom: '2rem' }}>
                <div className="card">
                  <div className="card-header"><h3>Asset Class Distribution</h3></div>
                  <div className="card-body">
                    <div className="chart-container" style={{ height: '350px' }}>
                      {assetClassChartData && <Doughnut data={assetClassChartData} options={{ responsive: true, maintainAspectRatio: false, plugins: { legend: { position: 'right' } } }} />}
                    </div>
                  </div>
                </div>
                <div className="card">
                  <div className="card-header"><h3>Asset Class - Invested vs Current</h3></div>
                  <div className="card-body">
                    <div className="chart-container" style={{ height: '350px' }}>
                      <Bar
                        data={{
                          labels: Object.entries(assetClassData).filter(([_, d]) => !d.isDebt).map(([cat]) => cat),
                          datasets: [
                            {
                              label: 'Invested',
                              data: Object.entries(assetClassData).filter(([_, d]) => !d.isDebt).map(([_, d]) => d.invested),
                              backgroundColor: 'rgba(79, 70, 229, 0.7)',
                            },
                            {
                              label: 'Current Value',
                              data: Object.entries(assetClassData).filter(([_, d]) => !d.isDebt).map(([_, d]) => d.currentValue),
                              backgroundColor: 'rgba(16, 185, 129, 0.7)',
                            }
                          ]
                        }}
                        options={{
                          responsive: true,
                          maintainAspectRatio: false,
                          indexAxis: 'y',
                          plugins: { legend: { position: 'top' } },
                          scales: {
                            x: {
                              beginAtZero: true,
                              ticks: { callback: (value) => '₹' + (value / 100000).toFixed(1) + 'L' }
                            },
                            y: { ticks: { font: { size: 11 } } }
                          }
                        }}
                      />
                    </div>
                  </div>
                </div>
              </div>

              <div className="card">
                <div className="card-header"><h3>Asset Class Breakdown - {MONTHS[month - 1]} {year}</h3></div>
                <div className="card-body">
                  <div className="table-container">
                    <table>
                      <thead>
                        <tr>
                          <th>Asset Class</th>
                          <th style={{ textAlign: 'right' }}>Invested</th>
                          <th style={{ textAlign: 'right' }}>Current Value</th>
                          <th style={{ textAlign: 'right' }}>Gain/Loss</th>
                          <th style={{ textAlign: 'right' }}>Return %</th>
                          <th style={{ textAlign: 'right' }}>Allocation %</th>
                        </tr>
                      </thead>
                      <tbody>
                        {Object.entries(assetClassData)
                          .filter(([_, d]) => !d.isDebt)
                          .sort((a, b) => b[1].currentValue - a[1].currentValue)
                          .map(([cat, data], i) => {
                            const gain = data.currentValue - data.invested;
                            const returnPct = data.invested > 0 ? ((gain / data.invested) * 100).toFixed(2) : 0;
                            const totalAssets = Object.entries(assetClassData).filter(([_, d]) => !d.isDebt).reduce((sum, [_, d]) => sum + d.currentValue, 0);
                            const allocation = totalAssets > 0 ? ((data.currentValue / totalAssets) * 100).toFixed(1) : 0;
                            return (
                              <tr key={cat}>
                                <td>
                                  <span style={{ display: 'inline-block', width: '12px', height: '12px', borderRadius: '50%', backgroundColor: assetColor(cat).solid, marginRight: '0.5rem' }}></span>
                                  {cat}
                                </td>
                                <td style={{ textAlign: 'right' }} className="amount">{formatCurrency(data.invested)}</td>
                                <td style={{ textAlign: 'right' }} className="amount">{formatCurrency(data.currentValue)}</td>
                                <td style={{ textAlign: 'right' }} className={`amount ${gain >= 0 ? 'positive' : 'negative'}`}>{formatCurrency(gain)}</td>
                                <td style={{ textAlign: 'right' }} className={`amount ${gain >= 0 ? 'positive' : 'negative'}`}>{returnPct}%</td>
                                <td style={{ textAlign: 'right' }}>{allocation}%</td>
                              </tr>
                            );
                          })}
                        {Object.entries(assetClassData)
                          .filter(([_, d]) => d.isDebt && d.currentValue > 0)
                          .map(([cat, data]) => (
                            <tr key={cat} style={{ background: '#FEF2F2' }}>
                              <td style={{ color: 'var(--danger)' }}>{cat}</td>
                              <td style={{ textAlign: 'right' }}>-</td>
                              <td style={{ textAlign: 'right', color: 'var(--danger)', fontWeight: '600' }}>-{formatCurrency(data.currentValue)}</td>
                              <td style={{ textAlign: 'right' }}>-</td>
                              <td style={{ textAlign: 'right' }}>-</td>
                              <td style={{ textAlign: 'right' }}>-</td>
                            </tr>
                          ))}
                        {(() => {
                          const totalInvested = Object.entries(assetClassData).filter(([_, d]) => !d.isDebt).reduce((sum, [_, d]) => sum + d.invested, 0);
                          const totalCurrent = Object.entries(assetClassData).filter(([_, d]) => !d.isDebt).reduce((sum, [_, d]) => sum + d.currentValue, 0);
                          const totalDebt = Object.entries(assetClassData).filter(([_, d]) => d.isDebt).reduce((sum, [_, d]) => sum + d.currentValue, 0);
                          const totalGain = totalCurrent - totalInvested;
                          const netWorth = totalCurrent - totalDebt;
                          return (
                            <>
                              <tr style={{ fontWeight: '700', background: 'var(--gray-50)' }}>
                                <td>Total Assets</td>
                                <td style={{ textAlign: 'right' }} className="amount">{formatCurrency(totalInvested)}</td>
                                <td style={{ textAlign: 'right' }} className="amount">{formatCurrency(totalCurrent)}</td>
                                <td style={{ textAlign: 'right' }} className={`amount ${totalGain >= 0 ? 'positive' : 'negative'}`}>{formatCurrency(totalGain)}</td>
                                <td style={{ textAlign: 'right' }} className={`amount ${totalGain >= 0 ? 'positive' : 'negative'}`}>{totalInvested > 0 ? ((totalGain / totalInvested) * 100).toFixed(2) : 0}%</td>
                                <td style={{ textAlign: 'right' }}>100%</td>
                              </tr>
                              {totalDebt > 0 && (
                                <tr style={{ fontWeight: '700', background: '#FEF2F2' }}>
                                  <td style={{ color: 'var(--danger)' }}>Net Worth (Assets - Debt)</td>
                                  <td colSpan="2" style={{ textAlign: 'right', fontSize: '1.1rem', fontWeight: '700' }}>{formatCurrency(netWorth)}</td>
                                  <td colSpan="3"></td>
                                </tr>
                              )}
                            </>
                          );
                        })()}
                      </tbody>
                    </table>
                  </div>
                </div>
              </div>
            </div>
          ) : (
            <div className="empty-state">
              <h3>No data for this month</h3>
              <p>Select a month with entries to see asset class breakdown.</p>
            </div>
          )}
        </div>
      )}

      {/* ============ MONTHLY REPORT TAB ============ */}
      {activeTab === 'monthly' && (
        <div>
          <div className="month-selector">
            <label>Month:</label>
            <select value={month} onChange={(e) => setMonth(Number(e.target.value))}>
              {MONTHS.map((m, i) => <option key={i} value={i + 1}>{m}</option>)}
            </select>
            <label>Year:</label>
            <input type="number" value={year} onChange={(e) => setYear(Number(e.target.value))} min="2020" max="2050" />
          </div>

          {summary && (
            <div>
              <div className="stats-grid" style={{ marginBottom: '2rem' }}>
                <div className="stat-card">
                  <div className="stat-label">Total Family Invested</div>
                  <div className="stat-value">{formatCurrency(summary.consolidated.totalInvested)}</div>
                </div>
                <div className="stat-card">
                  <div className="stat-label">Total Current Value</div>
                  <div className="stat-value">{formatCurrency(summary.consolidated.totalCurrentValue)}</div>
                </div>
                <div className="stat-card">
                  <div className="stat-label">Total Interest</div>
                  <div className="stat-value" style={{ color: summary.consolidated.totalInterest >= 0 ? 'var(--success)' : 'var(--danger)' }}>
                    {formatCurrency(summary.consolidated.totalInterest)}
                  </div>
                </div>
                {summary.consolidated.totalDebt > 0 && (
                  <div className="stat-card" style={{ borderLeft: '4px solid var(--danger)' }}>
                    <div className="stat-label">Total Debt</div>
                    <div className="stat-value" style={{ color: 'var(--danger)' }}>-{formatCurrency(summary.consolidated.totalDebt)}</div>
                  </div>
                )}
                <div className="stat-card" style={{ borderLeft: '4px solid var(--primary)' }}>
                  <div className="stat-label">Family Net Worth</div>
                  <div className="stat-value">{formatCurrency(summary.consolidated.netWorth)}</div>
                </div>
              </div>

              <div className="card" style={{ marginBottom: '1.5rem' }}>
                <div className="card-header"><h3>Individual Breakdown - {MONTHS[month - 1]} {year}</h3></div>
                <div className="card-body">
                  <div className="table-container">
                    <table>
                      <thead>
                        <tr>
                          <th>Member</th>
                          <th style={{ textAlign: 'right' }}>Invested</th>
                          <th style={{ textAlign: 'right' }}>Current Value</th>
                          <th style={{ textAlign: 'right' }}>Interest</th>
                          <th style={{ textAlign: 'right' }}>Debt</th>
                          <th style={{ textAlign: 'right' }}>Net Worth</th>
                          <th style={{ textAlign: 'right' }}>Share %</th>
                        </tr>
                      </thead>
                      <tbody>
                        {summary.summary.map(({ member, totalInvested, totalCurrentValue, totalInterest, totalDebt, netWorth, interestPercentage }) => {
                          const totalNetWorth = summary.consolidated.netWorth;
                          const sharePercent = totalNetWorth > 0 ? ((netWorth / totalNetWorth) * 100).toFixed(1) : 0;
                          return (
                            <tr key={member.id}>
                              <td>
                                <span className="member-dot" style={{ backgroundColor: member.color }}></span>
                                <strong>{member.name}</strong>
                                <span style={{ color: 'var(--gray-400)', marginLeft: '0.5rem', fontSize: '0.8rem' }}>({member.label})</span>
                              </td>
                              <td style={{ textAlign: 'right' }} className="amount">{formatCurrency(totalInvested)}</td>
                              <td style={{ textAlign: 'right' }} className="amount">{formatCurrency(totalCurrentValue)}</td>
                              <td style={{ textAlign: 'right' }} className={`amount ${totalInterest >= 0 ? 'positive' : 'negative'}`}>
                                {formatCurrency(totalInterest)}
                              </td>
                              <td style={{ textAlign: 'right', color: totalDebt > 0 ? 'var(--danger)' : '' }}>
                                {totalDebt > 0 ? `-${formatCurrency(totalDebt)}` : '-'}
                              </td>
                              <td style={{ textAlign: 'right', fontWeight: '600' }}>{formatCurrency(netWorth)}</td>
                              <td style={{ textAlign: 'right' }}>{sharePercent}%</td>
                            </tr>
                          );
                        })}
                        <tr style={{ fontWeight: '700', background: 'var(--gray-50)' }}>
                          <td>Total Family</td>
                          <td style={{ textAlign: 'right' }} className="amount">{formatCurrency(summary.consolidated.totalInvested)}</td>
                          <td style={{ textAlign: 'right' }} className="amount">{formatCurrency(summary.consolidated.totalCurrentValue)}</td>
                          <td style={{ textAlign: 'right' }} className={`amount ${summary.consolidated.totalInterest >= 0 ? 'positive' : 'negative'}`}>
                            {formatCurrency(summary.consolidated.totalInterest)}
                          </td>
                          <td style={{ textAlign: 'right', color: 'var(--danger)' }}>
                            {summary.consolidated.totalDebt > 0 ? `-${formatCurrency(summary.consolidated.totalDebt)}` : '-'}
                          </td>
                          <td style={{ textAlign: 'right', fontWeight: '700' }}>{formatCurrency(summary.consolidated.netWorth)}</td>
                          <td style={{ textAlign: 'right' }}>100%</td>
                        </tr>
                      </tbody>
                    </table>
                  </div>
                </div>
              </div>

              {summary.summary.map(({ member, categoryBreakdown, entryCount }) => {
                if (entryCount === 0) return null;
                return (
                  <div className="card" key={member.id} style={{ marginTop: '1.5rem' }}>
                    <div className="card-header">
                      <h3>
                        <span className="member-dot" style={{ backgroundColor: member.color }}></span>
                        {member.name} - Category Breakdown
                      </h3>
                    </div>
                    <div className="card-body">
                      <div className="table-container">
                        <table>
                          <thead>
                            <tr>
                              <th>Category</th>
                              <th style={{ textAlign: 'right' }}>Invested</th>
                              <th style={{ textAlign: 'right' }}>Current Value</th>
                              <th style={{ textAlign: 'right' }}>Gain/Loss</th>
                            </tr>
                          </thead>
                          <tbody>
                            {Object.entries(categoryBreakdown).map(([cat, data]) => {
                              if (data.isDebt) {
                                return (
                                  <tr key={cat} style={{ background: '#FEF2F2' }}>
                                    <td style={{ color: 'var(--danger)' }}>{cat}</td>
                                    <td style={{ textAlign: 'right' }}>-</td>
                                    <td style={{ textAlign: 'right', color: 'var(--danger)', fontWeight: '600' }}>
                                      -{formatCurrency(data.currentValue)}
                                    </td>
                                    <td style={{ textAlign: 'right', color: 'var(--danger)', fontWeight: '600' }}>
                                      -{formatCurrency(data.currentValue)}
                                    </td>
                                  </tr>
                                );
                              }
                              return (
                                <tr key={cat}>
                                  <td>{cat}</td>
                                  <td style={{ textAlign: 'right' }} className="amount">{formatCurrency(data.invested)}</td>
                                  <td style={{ textAlign: 'right' }} className="amount">{formatCurrency(data.currentValue)}</td>
                                  <td style={{ textAlign: 'right' }} className={`amount ${(data.currentValue - data.invested) >= 0 ? 'positive' : 'negative'}`}>
                                    {formatCurrency(data.currentValue - data.invested)}
                                  </td>
                                </tr>
                              );
                            })}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

export default ReportsPage;
