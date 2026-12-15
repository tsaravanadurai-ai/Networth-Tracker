// Best-effort text extraction from an uploaded document buffer, for search.
// Handles text-based PDFs, Word (.docx), and plain text / csv. Scanned images
// and image-only PDFs yield no text (OCR is not done here). Never throws.

const MAX_CHARS = 200000; // cap stored text to keep DB rows reasonable

async function extractText(buffer, mimetype, filename) {
  const mt = (mimetype || '').toLowerCase();
  const name = (filename || '').toLowerCase();
  try {
    if (mt.includes('pdf') || name.endsWith('.pdf')) {
      const pdfParse = require('pdf-parse');
      const data = await pdfParse(buffer);
      return clean(data.text);
    }
    if (mt.includes('wordprocessingml') || name.endsWith('.docx')) {
      const mammoth = require('mammoth');
      const r = await mammoth.extractRawText({ buffer });
      return clean(r.value);
    }
    if (mt.startsWith('text/') || name.endsWith('.txt') || name.endsWith('.csv') || name.endsWith('.md')) {
      return clean(buffer.toString('utf8'));
    }
  } catch (e) {
    // extraction failed (corrupt/encrypted/scanned) — just store nothing
    return '';
  }
  return '';
}

function clean(t) {
  if (!t) return '';
  return t.replace(/\s+/g, ' ').trim().slice(0, MAX_CHARS);
}

module.exports = { extractText };
