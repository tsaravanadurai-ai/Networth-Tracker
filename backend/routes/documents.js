const express = require('express');
const multer = require('multer');
const { getDb } = require('../db');
const { authenticateToken } = require('../middleware/auth');
const { extractText } = require('../extractText');

const router = express.Router();
router.use(authenticateToken);

// Keep the upload in memory so we can store it in the database (Render's disk is
// wiped on each redeploy). Cap each file at 5MB to stay within row-size limits.
const MAX_BYTES = 5 * 1024 * 1024;
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: MAX_BYTES } });

// List documents (metadata only — never ship the file blob in the list).
router.get('/', async (req, res) => {
  try {
    const db = getDb();
    const rows = (await db.execute(
      `SELECT d.id, d.title, d.category, d.file_name, d.mime_type, d.file_size,
              d.notes, d.member_id, d.uploaded_by, d.created_at, m.name as member_name
       FROM documents d LEFT JOIN family_members m ON m.id = d.member_id
       ORDER BY d.created_at DESC`
    )).rows;
    res.json(rows);
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// Upload a new document.
router.post('/', upload.single('file'), async (req, res) => {
  try {
    if (!req.file) return res.status(400).json({ error: 'No file uploaded' });
    const { title, category, notes, member_id } = req.body;
    if (!title || !title.trim()) return res.status(400).json({ error: 'Title is required' });
    const db = getDb();
    const base64 = req.file.buffer.toString('base64');
    const contentText = await extractText(req.file.buffer, req.file.mimetype, req.file.originalname);
    await db.execute({
      sql: `INSERT INTO documents (title, category, file_name, mime_type, file_size, file_data, notes, member_id, uploaded_by, content_text)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      args: [
        title.trim(),
        (category || '').trim(),
        req.file.originalname,
        req.file.mimetype || '',
        req.file.size,
        base64,
        (notes || '').trim(),
        member_id ? parseInt(member_id) : null,
        req.user.username || '',
        contentText,
      ],
    });
    res.json({ message: 'Document uploaded' });
  } catch (err) {
    if (err.code === 'LIMIT_FILE_SIZE') return res.status(400).json({ error: 'File is too large (max 5MB)' });
    res.status(500).json({ error: err.message });
  }
});

// Update a document's metadata (not the file itself).
router.put('/:id', async (req, res) => {
  try {
    const { title, category, notes, member_id } = req.body;
    const db = getDb();
    await db.execute({
      sql: 'UPDATE documents SET title = ?, category = ?, notes = ?, member_id = ? WHERE id = ?',
      args: [(title || '').trim(), (category || '').trim(), (notes || '').trim(), member_id ? parseInt(member_id) : null, parseInt(req.params.id)],
    });
    res.json({ message: 'Document updated' });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// Download / view a document's file.
router.get('/:id/download', async (req, res) => {
  try {
    const db = getDb();
    const rows = (await db.execute({
      sql: 'SELECT title, file_name, mime_type, file_data FROM documents WHERE id = ?',
      args: [parseInt(req.params.id)],
    })).rows;
    if (rows.length === 0) return res.status(404).json({ error: 'Not found' });
    const doc = rows[0];
    const buffer = Buffer.from(doc.file_data, 'base64');
    const disposition = req.query.inline === '1' ? 'inline' : 'attachment';
    res.setHeader('Content-Type', doc.mime_type || 'application/octet-stream');
    res.setHeader('Content-Disposition', `${disposition}; filename="${encodeURIComponent(doc.file_name)}"`);
    res.send(buffer);
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// Delete a document.
router.delete('/:id', async (req, res) => {
  try {
    const db = getDb();
    await db.execute({ sql: 'DELETE FROM documents WHERE id = ?', args: [parseInt(req.params.id)] });
    res.json({ message: 'Document deleted' });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// Re-extract searchable text for existing documents that have none yet.
router.post('/reindex', async (req, res) => {
  try {
    const db = getDb();
    const rows = (await db.execute("SELECT id, file_name, mime_type, file_data FROM documents WHERE content_text IS NULL OR content_text = ''")).rows;
    let updated = 0;
    for (const d of rows) {
      const buffer = Buffer.from(d.file_data, 'base64');
      const text = await extractText(buffer, d.mime_type, d.file_name);
      if (text) {
        await db.execute({ sql: 'UPDATE documents SET content_text = ? WHERE id = ?', args: [text, d.id] });
        updated++;
      }
    }
    res.json({ message: `Reindexed ${updated} of ${rows.length} document(s)`, updated, scanned: rows.length });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

module.exports = router;
