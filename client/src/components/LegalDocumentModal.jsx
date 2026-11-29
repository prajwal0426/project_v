import { useCallback, useEffect, useRef, useState } from 'react';
import { X } from 'lucide-react';
import { LEGAL_DOCUMENTS } from '../services/legal.js';

export default function LegalDocumentModal({ documentType, onClose, onAgree, returnFocusRef, version }) {
  const closeButtonRef = useRef(null);
  const closeTimerRef = useRef(0);
  const closingRef = useRef(false);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const [closing, setClosing] = useState(false);
  const legalDocument = documentType ? LEGAL_DOCUMENTS[documentType] : null;

  const triggerClose = useCallback(() => {
    if (closingRef.current) return;
    const reduced = typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    if (reduced) {
      onCloseRef.current?.();
      return;
    }
    closingRef.current = true;
    setClosing(true);
    window.clearTimeout(closeTimerRef.current);
    closeTimerRef.current = window.setTimeout(() => {
      closingRef.current = false;
      setClosing(false);
      onCloseRef.current?.();
    }, 145);
  }, []);

  useEffect(() => () => window.clearTimeout(closeTimerRef.current), []);

  useEffect(() => {
    if (!legalDocument) {
      closingRef.current = false;
      setClosing(false);
      return undefined;
    }

    closingRef.current = false;
    setClosing(false);
    const previousOverflow = globalThis.document.body.style.overflow;
    globalThis.document.body.style.overflow = 'hidden';
    closeButtonRef.current?.focus();

    function closeOnEscape(event) {
      if (event.key === 'Escape') {
        triggerClose();
      }
    }

    window.addEventListener('keydown', closeOnEscape);

    return () => {
      globalThis.document.body.style.overflow = previousOverflow;
      window.removeEventListener('keydown', closeOnEscape);
      returnFocusRef?.current?.focus();
    };
  }, [legalDocument, triggerClose, returnFocusRef]);

  if (!legalDocument) {
    return null;
  }

  return (
    <div className={`legal-modal-layer${closing ? ' is-closing' : ''}`} onClick={triggerClose} role="presentation">
      <article className={`legal-modal glass glass-tier-primary${closing ? ' is-closing' : ''}`} onClick={(event) => event.stopPropagation()} role="dialog" aria-modal="true" aria-labelledby="legal-title">
        <button ref={closeButtonRef} className="auth-close icon-button" type="button" onClick={triggerClose} aria-label={`Close ${legalDocument.title}`}>
          <X size={18} />
        </button>
        <p className="eyebrow">VERTEX LEGAL</p>
        <h2 id="legal-title">{legalDocument.title}</h2>
        <p>Version {version || legalDocument.version}</p>
        <div className="legal-document-body">
          {legalDocument.sections.map(([heading, text]) => (
            <section key={heading}>
              <h3>{heading}</h3>
              <p>{text}</p>
            </section>
          ))}
        </div>
        {onAgree ? (
          <div className="legal-actions">
            <button className="primary" type="button" onClick={onAgree}>OK</button>
          </div>
        ) : null}
      </article>
    </div>
  );
}
