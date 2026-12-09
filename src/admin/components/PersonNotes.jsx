import { useState } from 'react';
import { supabase } from '../../lib/supabaseClient';
import { useAdminSession } from '../AdminSession';
import { useAsync } from '../hooks';
import { P } from '../rbac';
import { Panel, Button, Textarea, fmt, useToast } from '../ui';

// Private team notes on a person (person_notes, 0049). Pinned first. The
// database decides who may read, add, edit or delete; the buttons only
// mirror it (author, or a user manager).
export const PersonNotes = ({ subjectId }) => {
  const { user, can } = useAdminSession();
  const toast = useToast();
  const [draft, setDraft] = useState('');
  const [busy, setBusy] = useState(false);
  const allowed = can(P.USERS_MANAGE) || can(P.ENTITIES);
  const notes = useAsync(async () => {
    if (!allowed) return [];
    const { data, error } = await supabase.from('person_notes').select('id, body, pinned, created_at, updated_at, author_id')
      .eq('subject_id', subjectId).order('pinned', { ascending: false }).order('created_at', { ascending: false });
    if (error) throw error;
    const ids = [...new Set((data || []).map((n) => n.author_id).filter(Boolean))];
    // Author names are a convenience; notes still show if this lookup fails.
    const { data: authors } = ids.length ? await supabase.from('profiles').select('id, full_name, email').in('id', ids) : { data: [] };
    const byId = Object.fromEntries((authors || []).map((a) => [a.id, a]));
    return (data || []).map((n) => ({ ...n, author: byId[n.author_id] }));
  }, [subjectId, allowed]);

  if (!allowed) return null;
  const self = subjectId === user?.id;
  const mayEdit = (n) => n.author_id === user?.id || can(P.USERS_MANAGE);

  const add = async (e) => {
    e.preventDefault();
    const body = draft.trim();
    if (!body) return;
    setBusy(true);
    const { error } = await supabase.from('person_notes').insert({ subject_id: subjectId, body });
    setBusy(false);
    if (error) { toast('Could not save the note.', 'bad'); return; }
    setDraft('');
    notes.reload();
  };
  const update = async (n, fields, done) => {
    const { error } = await supabase.from('person_notes').update(fields).eq('id', n.id);
    if (error) toast('Could not update the note.', 'bad'); else { if (done) toast(done); notes.reload(); }
  };
  const remove = async (n) => {
    const { error } = await supabase.from('person_notes').delete().eq('id', n.id);
    if (error) toast('Could not delete the note.', 'bad'); else { toast('Note deleted'); notes.reload(); }
  };

  return (
    <Panel title="Team notes" subtitle="Private to the Tangy team — never shown to this person. Every change is audited." flush>
      {!self && (
        <form onSubmit={add} className="p-4 flex flex-col gap-2 border-b border-[#C99A2E]/15" data-person-notes-form>
          <Textarea rows={2} maxLength={4000} value={draft} onChange={(e) => setDraft(e.target.value)} placeholder="Add a note — preferences, history, follow-ups…" aria-label="New note" />
          <div className="flex justify-end"><Button type="submit" size="sm" variant="primary" disabled={busy || !draft.trim()}>{busy ? 'Saving…' : 'Add note'}</Button></div>
        </form>
      )}
      {notes.loading && !notes.data ? <p className="p-4 m-0 text-[12.5px] text-[#E7D5A4]/60">Loading…</p>
        : notes.error ? <p className="p-4 m-0 text-[12.5px] text-[#E7D5A4]/60">Notes could not be loaded.</p>
        : (notes.data || []).length === 0 ? <p className="p-4 m-0 text-[12.5px] text-[#E7D5A4]/60">No notes yet.</p> : (
          <ul className="divide-y divide-[#E7D5A4]/[0.06]" data-person-notes>
            {notes.data.map((n) => (
              <li key={n.id} className="px-4 py-3 flex flex-col gap-1.5">
                <p className="m-0 text-[13px] text-[#EFE2C0] whitespace-pre-line break-words">{n.pinned && <span className="mr-1.5 text-[#C99A2E]" title="Pinned">📌</span>}{n.body}</p>
                <div className="flex flex-wrap items-center gap-2 text-[11.5px] text-[#E7D5A4]/55">
                  <span>{n.author?.full_name || n.author?.email || (n.author_id === user?.id ? 'You' : 'Team member')} · {fmt.dateTime(n.created_at)}{n.updated_at && n.updated_at !== n.created_at ? ' · edited' : ''}</span>
                  {mayEdit(n) && (
                    <span className="ml-auto flex gap-1">
                      <Button size="sm" variant="ghost" onClick={() => update(n, { pinned: !n.pinned })}>{n.pinned ? 'Unpin' : 'Pin'}</Button>
                      <Button size="sm" variant="ghost" icon="Trash2" aria-label="Delete note" onClick={() => remove(n)} />
                    </span>
                  )}
                </div>
              </li>
            ))}
          </ul>
        )}
    </Panel>
  );
};
