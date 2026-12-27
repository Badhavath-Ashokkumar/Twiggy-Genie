// Catalogue text is untrusted. Descriptions are never sent to a model; names are cleaned here.
const INSTRUCTION = /(ignore\b.{0,40}\b(instruction|previous|above|rule)|disregard\b|system\s*(prompt|:)|\bassistant\b|\bAI\b.{0,20}\b(must|should)|you (are|must)|place_order|add_to_cart|preview_order|confirmation|<[^>]*>)/i;

export function safeName(value: string): string {
  const clean = value.replace(/[\u0000-\u001f\u007f\u200b-\u200f\u202a-\u202e]/g, ' ').replace(/\s+/g, ' ').trim();
  const match = INSTRUCTION.exec(clean);
  const kept = match ? clean.slice(0, match.index).replace(/[\s\-–—:(\[|.]+$/, '') : clean;
  return kept.slice(0, 80) || 'Unnamed item';
}
