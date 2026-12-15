import React, { useState, useRef, useEffect } from 'react';
import api from '../utils/api';

const SUGGESTIONS = [
  'What is my total net worth?',
  'How much gold do we have?',
  'Value of mutual funds?',
  'How much debt do we have?',
  'Show my documents',
];

function ChatbotPage() {
  const [messages, setMessages] = useState([
    { from: 'bot', text: 'Hi! Ask me about your family finances or stored documents. Try one of the suggestions below, or type "help".' },
  ]);
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  const endRef = useRef(null);

  useEffect(() => { endRef.current && endRef.current.scrollIntoView({ behavior: 'smooth' }); }, [messages, busy]);

  const send = async (text) => {
    const question = (text != null ? text : input).trim();
    if (!question || busy) return;
    setMessages(m => [...m, { from: 'user', text: question }]);
    setInput('');
    setBusy(true);
    try {
      const res = await api.post('/chatbot/ask', { question });
      setMessages(m => [...m, { from: 'bot', text: res.data.answer || "Sorry, I couldn't work that out." }]);
    } catch (err) {
      setMessages(m => [...m, { from: 'bot', text: 'Error: ' + (err.response?.data?.error || err.message) }]);
    } finally { setBusy(false); }
  };

  return (
    <div>
      <h2 style={{ marginBottom: '1rem' }}>Assistant</h2>
      <div className="card" style={{ display: 'flex', flexDirection: 'column', height: 'calc(100vh - 220px)', minHeight: '420px' }}>
        <div style={{ flex: 1, overflowY: 'auto', padding: '1rem' }}>
          {messages.map((m, i) => (
            <div key={i} style={{ display: 'flex', justifyContent: m.from === 'user' ? 'flex-end' : 'flex-start', marginBottom: '0.75rem' }}>
              <div style={{
                maxWidth: '80%', padding: '0.6rem 0.9rem', borderRadius: '14px', whiteSpace: 'pre-wrap', fontSize: '0.92rem', lineHeight: 1.45,
                background: m.from === 'user' ? 'var(--primary, #4F46E5)' : 'var(--gray-100, #F3F4F6)',
                color: m.from === 'user' ? '#fff' : 'var(--gray-800, #1F2937)',
                borderBottomRightRadius: m.from === 'user' ? '4px' : '14px',
                borderBottomLeftRadius: m.from === 'bot' ? '4px' : '14px',
              }}>{m.text}</div>
            </div>
          ))}
          {busy && <div style={{ color: 'var(--gray-500)', fontSize: '0.85rem', padding: '0 0.5rem' }}>Thinking…</div>}
          <div ref={endRef} />
        </div>

        <div style={{ borderTop: '1px solid var(--gray-200, #E5E7EB)', padding: '0.75rem' }}>
          <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap', marginBottom: '0.6rem' }}>
            {SUGGESTIONS.map(s => (
              <button key={s} type="button" onClick={() => send(s)} disabled={busy}
                style={{ fontSize: '0.78rem', padding: '0.3rem 0.6rem', borderRadius: '999px', border: '1px solid var(--gray-300, #D1D5DB)', background: '#fff', cursor: 'pointer', color: 'var(--gray-700, #374151)' }}>
                {s}
              </button>
            ))}
          </div>
          <form onSubmit={e => { e.preventDefault(); send(); }} style={{ display: 'flex', gap: '0.5rem' }}>
            <input className="form-control" value={input} onChange={e => setInput(e.target.value)} placeholder="Ask a question…" style={{ flex: 1 }} />
            <button className="btn btn-primary" disabled={busy || !input.trim()}>Send</button>
          </form>
        </div>
      </div>
    </div>
  );
}

export default ChatbotPage;
