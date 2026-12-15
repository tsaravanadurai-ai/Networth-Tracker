import React, { useState, useEffect, useRef } from 'react';
import api from '../utils/api';
import { useAuth, can } from '../context/AuthContext';

function formatSize(bytes) {
  if (!bytes) return '';
  if (bytes < 1024) return bytes + ' B';
  if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(0) + ' KB';
  return (bytes / 1024 / 1024).toFixed(1) + ' MB';
}

function DocumentsPage() {
  const { user } = useAuth();
  const canEdit = can(user, 'documents', 'edit');
  const [docs, setDocs] = useState([]);
  const [members, setMembers] = useState([]);
  const [loading, setLoading] = useState(true);
  const [showForm, setShowForm] = useState(false);
  const [title, setTitle] = useState('');
  const [category, setCategory] = useState('');
  const [memberId, setMemberId] = useState('');
  const [notes, setNotes] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const [armed, setArmed] = useState(null); // id pending delete confirm
  const fileRef = useRef(null);

  const load = () => {
    setLoading(true);
    api.get('/documents').then(r => setDocs(r.data)).catch(() => {}).finally(() => setLoading(false));
  };
  useEffect(() => {
    load();
    api.get('/entries/members').then(r => setMembers(r.data)).catch(() => {});
  }, []);

  const showMsg = (m) => { setMsg(m); setTimeout(() => setMsg(''), 5000); };

  const handleUpload = async (e) => {
    e.preventDefault();
    const file = fileRef.current && fileRef.current.files[0];
    if (!title.trim()) return showMsg('Please add a title');
    if (!file) return showMsg('Please choose a file');
    if (file.size > 5 * 1024 * 1024) return showMsg('File is too large (max 5MB)');
    setBusy(true);
    const fd = new FormData();
    fd.append('title', title.trim());
    fd.append('category', category.trim());
    fd.append('notes', notes.trim());
    if (memberId) fd.append('member_id', memberId);
    fd.append('file', file);
    try {
      await api.post('/documents', fd, { headers: { 'Content-Type': 'multipart/form-data' } });
      setTitle(''); setCategory(''); setNotes(''); setMemberId('');
      if (fileRef.current) fileRef.current.value = '';
      setShowForm(false);
      showMsg('Document uploaded');
      load();
    } catch (err) { showMsg('Error: ' + (err.response?.data?.error || err.message)); }
    finally { setBusy(false); }
  };

  const download = async (doc, inline) => {
    try {
      const res = await api.get(`/documents/${doc.id}/download${inline ? '?inline=1' : ''}`, { responseType: 'blob' });
      const url = window.URL.createObjectURL(res.data);
      if (inline) {
        window.open(url, '_blank');
      } else {
        const a = document.createElement('a');
        a.href = url; a.download = doc.file_name || doc.title;
        document.body.appendChild(a); a.click(); a.remove();
      }
      setTimeout(() => window.URL.revokeObjectURL(url), 10000);
    } catch (err) { showMsg('Error opening file'); }
  };

  const remove = async (id) => {
    if (armed !== id) { setArmed(id); setTimeout(() => setArmed(a => (a === id ? null : a)), 4000); return; }
    setArmed(null);
    try { await api.delete(`/documents/${id}`); load(); showMsg('Deleted'); }
    catch (err) { showMsg('Error deleting'); }
  };

  return (
    <div>
      <div className="card-header" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1rem' }}>
        <h2 style={{ margin: 0 }}>Important Documents</h2>
        {canEdit && <button className="btn btn-primary" onClick={() => setShowForm(s => !s)}>{showForm ? 'Close' : '+ Add document'}</button>}
      </div>

      {msg && <div style={{ background: 'var(--gray-50)', borderRadius: '8px', padding: '0.5rem 1rem', marginBottom: '1rem', fontSize: '0.9rem' }}>{msg}</div>}

      {showForm && canEdit && (
        <div className="card" style={{ marginBottom: '1.5rem' }}>
          <div className="card-body">
            <form onSubmit={handleUpload}>
              <div className="form-row">
                <div className="form-group">
                  <label className="form-label">Title *</label>
                  <input className="form-control" value={title} onChange={e => setTitle(e.target.value)} placeholder="e.g. PAN Card, Insurance Policy" />
                </div>
                <div className="form-group">
                  <label className="form-label">Category</label>
                  <input className="form-control" value={category} onChange={e => setCategory(e.target.value)} placeholder="e.g. Insurance, Tax, Property" list="doc-cats" />
                  <datalist id="doc-cats">
                    <option value="Insurance" /><option value="Tax" /><option value="Property" />
                    <option value="Bank" /><option value="Investment" /><option value="Identity" /><option value="Medical" />
                  </datalist>
                </div>
              </div>
              <div className="form-row">
                <div className="form-group">
                  <label className="form-label">Member (optional)</label>
                  <select className="form-control" value={memberId} onChange={e => setMemberId(e.target.value)}>
                    <option value="">Family (shared)</option>
                    {members.map(m => <option key={m.id} value={m.id}>{m.name}</option>)}
                  </select>
                </div>
                <div className="form-group">
                  <label className="form-label">File * (max 5MB)</label>
                  <input ref={fileRef} type="file" className="form-control" />
                </div>
              </div>
              <div className="form-group">
                <label className="form-label">Notes</label>
                <input className="form-control" value={notes} onChange={e => setNotes(e.target.value)} placeholder="Optional notes (e.g. policy number, expiry)" />
              </div>
              <button className="btn btn-primary" disabled={busy}>{busy ? 'Uploading…' : 'Upload'}</button>
            </form>
          </div>
        </div>
      )}

      {loading ? <p>Loading…</p> : docs.length === 0 ? (
        <div className="card"><div className="card-body"><p style={{ color: 'var(--gray-500)', margin: 0 }}>No documents yet.{canEdit ? ' Click "Add document" to upload your first one.' : ''}</p></div></div>
      ) : (
        <div className="card">
          <div className="table-container">
            <table>
              <thead>
                <tr>
                  <th>Title</th><th>Category</th><th>Member</th><th>Size</th><th>Added</th><th style={{ textAlign: 'right' }}>Actions</th>
                </tr>
              </thead>
              <tbody>
                {docs.map(d => (
                  <tr key={d.id}>
                    <td>
                      <strong>{d.title}</strong>
                      {d.notes ? <div style={{ fontSize: '0.8rem', color: 'var(--gray-500)' }}>{d.notes}</div> : null}
                    </td>
                    <td>{d.category || '—'}</td>
                    <td>{d.member_name || 'Family'}</td>
                    <td>{formatSize(d.file_size)}</td>
                    <td>{d.created_at ? new Date(d.created_at).toLocaleDateString() : ''}</td>
                    <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>
                      <button className="btn btn-secondary btn-sm" onClick={() => download(d, true)}>View</button>{' '}
                      <button className="btn btn-secondary btn-sm" onClick={() => download(d, false)}>Download</button>
                      {canEdit && <>{' '}<button className="btn btn-sm" style={{ background: armed === d.id ? '#DC2626' : '#FEE2E2', color: armed === d.id ? '#fff' : '#991B1B' }} onClick={() => remove(d.id)}>{armed === d.id ? 'Confirm' : 'Delete'}</button></>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}

export default DocumentsPage;
