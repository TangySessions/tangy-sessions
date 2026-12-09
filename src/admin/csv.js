// CSV export shared by the admin console. Cells are quoted, and values that a
// spreadsheet would run as a formula (=, +, -, @, tab, CR) get a leading
// apostrophe — names and notes are user-entered.
export const csvCell = (v) => {
  let s = String(v ?? '');
  // Plain numbers and phone numbers (+91 98765 43210) are left alone.
  if (/^[=+\-@\t\r]/.test(s) && !/^[+-]?[\d\s().-]+$/.test(s)) s = `'${s}`;
  return `"${s.replace(/"/g, '""')}"`;
};

export const toCsv = (header, rows) => [header, ...rows].map((r) => r.map(csvCell).join(',')).join('\r\n');

export function downloadCsv(name, header, rows) {
  // BOM so Excel opens UTF-8 (₹, names) correctly.
  const blob = new Blob(['﻿', toCsv(header, rows)], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `tangy-${name}-${new Date().toISOString().slice(0, 10)}.csv`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
