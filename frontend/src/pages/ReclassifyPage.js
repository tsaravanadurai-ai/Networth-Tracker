import React, { useState, useEffect } from 'react';
import api from '../utils/api';
import { CATEGORIES } from '../utils/helpers';

// Bulk tool: move every entry of one category (e.g. a liability type) to another,
// optionally limited to a member and/or a starting year. Head-only.
function ReclassifyPage() {
  const [members, setMembers] = useState([]);
  const [existing, setExisting] = useState([]); // [{category, count}]
  const [fromCat, setFromCat] = useState('');
  const [toCat, setToCat] = useState('');
  const [memberId, setMemberId] = useState('all');
  const [fromYear, setFromYear] = useState('');
  const [preview, setPreview] = useState(null);
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);
  const [confirming, setConfirming] = useState(false);

  useEffect(() => {
    api.get('/entries/members').then(r => setMembers(r.data)).catch(() => {});
    api.get('/entries/distinct-categories').then(r => setExisting(r.data)).catch(() => {});
  }, []);

  // Target list: canonical categories plus any custom ones already in the data.
  const targetCategories = Array.from(new Set([...CATEGORIES, ...existing.map(e => e.category)])).sort();

  const showMsg = (m) => { setMsg(m); setTimeout(() => setMsg(''), 6000); };

  const runPreview = async () => {
    if (!fromCat) return showMsg('Pick a category to migrate from');
    setBusy(true); setPreview(null);
    try {
      const params = new URLSearchParams({ from: fromCat });
      if (memberId !== 'all') params.append('memberId', memberId);
      if (fromYear) params.append('fromYear', fromYear);
      const res = await api.get('/entries/reclassify-preview?' + params.toString());
      setPreview(res.data);
      if (res.data.total === 0) showMsg('No entries match this filter');
    } catch (err) { showMsg('Error: ' + (err.response?.data?.error || err.message)); }
    finally { setBusy(false); }
  };

  const scopeLabel = memberId === 'all' ? 'all members' : (members.find(m => String(m.id) === String(memberId))?.name || 'selected member');
  const yearLabel = fromYear ? `from ${fromYear} onward` : 'all years';

  const requestApply = () => {
    if (!fromCat || !toCat) return showMsg('Pick both From and To categories');
    if (fromCat === toCat) return showMsg('From and To are the same');
    if (!preview || preview.total === 0) return showMsg('Run Preview first');
    setConfirming(true);
  };

  const doApply = async () => {
    setConfirming(false);
    setBusy(true);
    try {
      const body = { from: fromCat, to: toCat };
      if (memberId !== 'all') body.memberId = memberId;
      if (fromYear) body.fromYear = fromYear;
      const res = await api.post('/entries/reclassify', body);
      showMsg(res.data.message);
      setPreview(null);
      api.get('/entries/distinct-categories').then(r => setExisting(r.data)).catch(() => {});
    } catch (err) { showMsg('Error: ' + (err.response?.data?.error || err.message)); }
    finally { setBusy(false); }
  };

  return (
    <div className="card">
      <div className="card-header"><h3>Reclassify Category (bulk)</h3></div>
      <div className="card-body">
        <p style={{ fontSize: '0.85rem', color: 'var(--gray-500)', marginBottom: '1rem' }}>
          Move every entry of one category to another across your history — for example migrating one liability
          type to another over the past few years. Choose a starting year to limit the range, or leave it blank for all years.
          Preview first to see how many entries will change.
        </p>

        <div className="form-row" style={{ marginBottom: '1rem' }}>
          <div className="form-group">
            <label className="form-label">From (current category)</label>
            <select value={fromCat} onChange={e => { setFromCat(e.target.value); setPreview(null); setConfirming(false); }} className="form-control">
              <option value="">Select...</option>
              {existing.map(e => <option key={e.category} value={e.category}>{e.category} ({e.count})</option>)}
            </select>
          </div>
          <div className="form-group">
            <label className="form-label">To (new category)</label>
            <select value={toCat} onChange={e => setToCat(e.target.value)} className="form-control">
              <option value="">Select...</option>
              {targetCategories.map(c => <option key={c} value={c}>{c}</option>)}
            </select>
          </div>
        </div>

        <div className="form-row" style={{ marginBottom: '1rem' }}>
          <div className="form-group">
            <label className="form-label">Member</label>
            <select value={memberId} onChange={e => { setMemberId(e.target.value); setPreview(null); setConfirming(false); }} className="form-control">
              <option value="all">All members</option>
              {members.map(m => <option key={m.id} value={m.id}>{m.name}</option>)}
            </select>
          </div>
          <div className="form-group">
            <label className="form-label">From year (optional)</label>
            <input type="number" value={fromYear} onChange={e => { setFromYear(e.target.value); setPreview(null); setConfirming(false); }}
              placeholder="e.g. 2021" min="2000" max="2050" className="form-control" />
          </div>
        </div>

        {preview && preview.total > 0 && (
          <div style={{ background: 'var(--gray-50)', borderRadius: '8px', padding: '0.75rem 1rem', marginBottom: '1rem', fontSize: '0.9rem' }}>
            <strong>{preview.total}</strong> entries will change
            {preview.byYear.length > 0 && (
              <span style={{ color: 'var(--gray-500)' }}>
                {' '}— {preview.byYear.map(y => `${y.year}: ${y.count}`).join(', ')}
              </span>
            )}
          </div>
        )}

        {confirming && preview && (
          <div style={{ background: '#FEF2F2', border: '1px solid #FECACA', borderRadius: '8px', padding: '0.75rem 1rem', marginBottom: '1rem', fontSize: '0.9rem' }}>
            Reclassify <strong>{preview.total}</strong> entries from <strong>"{fromCat}"</strong> to <strong>"{toCat}"</strong> for {scopeLabel} ({yearLabel})?
            <div style={{ color: 'var(--gray-500)', fontSize: '0.8rem', margin: '0.25rem 0 0.75rem' }}>This updates historical data and cannot be auto-undone.</div>
            <div style={{ display: 'flex', gap: '0.5rem' }}>
              <button className="btn btn-primary" onClick={doApply} disabled={busy}>Yes, apply migration</button>
              <button className="btn btn-secondary" onClick={() => setConfirming(false)} disabled={busy}>Cancel</button>
            </div>
          </div>
        )}

        <div style={{ display: 'flex', gap: '0.5rem', alignItems: 'center' }}>
          <button className="btn btn-secondary" onClick={runPreview} disabled={busy}>Preview</button>
          <button className="btn btn-primary" onClick={requestApply} disabled={busy || !preview || preview.total === 0 || confirming}>Apply migration</button>
          {msg && <span style={{ fontSize: '0.85rem', marginLeft: '0.5rem' }}>{msg}</span>}
        </div>
      </div>
    </div>
  );
}

export default ReclassifyPage;
