import React, { useEffect, useRef, useState } from 'react';
import type { WikiArticle, WikiProposal } from '@shared/types';

type Props = {
  projectId: string;
  href: string;
  onClose: () => void;
  onSaved: (result: { ok: boolean; output: string }) => void;
};

export default function WikiReview({ projectId, href, onClose, onSaved }: Props) {
  const [article, setArticle] = useState<WikiArticle>();
  const [draft, setDraft] = useState<WikiProposal>();
  const [busy, setBusy] = useState('Reading the Markdown…');
  const [error, setError] = useState('');
  const dialog = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const modal = dialog.current!;
    modal.showModal();
    let live = true;
    window.omniTool.wikiArticle(projectId, href)
      .then((source) => { if (live) setArticle(source); })
      .catch((e) => { if (live) setError(e.message); })
      .finally(() => { if (live) setBusy(''); });
    return () => { live = false; modal.close(); };
  }, [projectId, href]);

  const review = async () => {
    if (!article || busy) return;
    setError('');
    setBusy(draft ? 'Saving and rebuilding…' : 'Sonnet is reviewing this page…');
    try {
      if (draft) onSaved(await window.omniTool.applyWikiPage(article, draft.markdown));
      else setDraft(await window.omniTool.previewWikiPage(article));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally { setBusy(''); }
  };

  return (
    <dialog className="modal-panel wiki-review" ref={dialog} aria-labelledby="review-title"
      onCancel={(event) => { event.preventDefault(); if (!busy || !draft) onClose(); }}>
      <h2 id="review-title">Update wiki page</h2>
      {article && <>
        <code className="review-path">{article.file}</code>
        <p>{draft
          ? 'Review the proposed Markdown and check the links. Saving replaces this article and rebuilds the wiki.'
          : 'Send the Markdown shown below to Claude Sonnet using your Claude Code account. The CLI account can differ from Claude Desktop. This uses the CLI account plan allowance. You can review the changes before saving.'}</p>
        {draft && <section className="review-checks">
          <strong>Consistency check</strong>
          {draft.issues.length ? <ul>{draft.issues.map((issue, i) => <li key={i}>{issue}</li>)}</ul>
            : <p>Sonnet reported no contradictions within this page.</p>}
        </section>}
        <div className="review-compare">
          <section><h3>Current page</h3><pre tabIndex={0}>{article.original}</pre></section>
          {draft && <section><h3>Sonnet proposal</h3><pre tabIndex={0}>{draft.markdown}</pre></section>}
        </div>
      </>}
      {busy && <p role="status">{busy}</p>}
      {error && <p role="alert">{error}</p>}
      <div className="review-actions">
        <button className="mini-btn" disabled={Boolean(busy && draft)} onClick={onClose}>{draft ? 'Discard' : 'Close'}</button>
        {article && <button className="mini-btn" disabled={Boolean(busy) || draft?.markdown === article.original} onClick={() => void review()}>
          {draft ? (draft.markdown === article.original ? 'No changes' : 'Save and rebuild') : 'Preview with Sonnet'}
        </button>}
      </div>
    </dialog>
  );
}
