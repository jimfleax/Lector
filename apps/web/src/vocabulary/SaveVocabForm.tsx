import type {
  CreateVocabularyRequest,
  VocabReviewStatus,
  VocabularyEntry,
} from "@lector/contracts";
import {
  MAX_VOCAB_CONTEXT_LENGTH,
  MAX_VOCAB_LANGUAGE_LENGTH,
  MAX_VOCAB_NOTE_LENGTH,
  MAX_VOCAB_TERM_LENGTH,
  VOCAB_REVIEW_STATUSES,
  normalizeTerm,
  validateVocabContext,
  validateVocabNote,
  validateVocabTerm,
} from "@lector/domain";
import { type FormEvent, useState } from "react";

export interface SaveVocabFormProps {
  readonly initialTerm?: string;
  readonly initialContext?: string;
  readonly initialLanguage?: string;
  readonly initialNote?: string;
  readonly defaultAiDefinition?: string;
  readonly initialReviewStatus?: VocabReviewStatus;
  readonly bookId?: string;
  readonly sourceAnnotationId?: string;
  readonly busy?: boolean;
  readonly errorMessage?: string | null;
  readonly onSave: (input: CreateVocabularyRequest) => Promise<VocabularyEntry | null>;
  readonly onCancel?: () => void;
}

export function SaveVocabForm(props: SaveVocabFormProps) {
  const {
    initialTerm = "",
    initialContext = "",
    initialLanguage = "",
    initialNote = "",
    defaultAiDefinition = "",
    initialReviewStatus = "new",
    bookId,
    sourceAnnotationId,
    busy = false,
    errorMessage = null,
    onSave,
    onCancel,
  } = props;

  const [term, setTerm] = useState(initialTerm);
  const [context, setContext] = useState(initialContext);
  const [language, setLanguage] = useState(initialLanguage);
  const [note, setNote] = useState(initialNote);
  const [aiDefinition, setAiDefinition] = useState(defaultAiDefinition);
  const [reviewStatus, setReviewStatus] = useState<VocabReviewStatus>(initialReviewStatus);
  const [validationError, setValidationError] = useState<string | null>(null);

  const normalizedPreview = normalizeTerm(term);
  const visibleError = validationError ?? errorMessage;

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const termResult = validateVocabTerm(term);
    if (!termResult.ok) {
      setValidationError(termResult.reason);
      return;
    }
    if (context !== "") {
      const contextResult = validateVocabContext(context);
      if (!contextResult.ok) {
        setValidationError(contextResult.reason);
        return;
      }
    }
    if (note !== "") {
      const noteResult = validateVocabNote(note);
      if (!noteResult.ok) {
        setValidationError(noteResult.reason);
        return;
      }
    }

    setValidationError(null);
    const trimmedLanguage = language.trim();
    const trimmedAiDefinition = aiDefinition.trim();
    const payload: CreateVocabularyRequest = {
      term: termResult.value,
      reviewStatus,
      ...(bookId ? { bookId } : {}),
      ...(sourceAnnotationId ? { sourceAnnotationId } : {}),
      ...(trimmedLanguage !== "" ? { language: trimmedLanguage } : {}),
      ...(context !== "" ? { context } : {}),
      ...(note !== "" ? { note } : {}),
      ...(trimmedAiDefinition !== "" ? { aiDefinition: trimmedAiDefinition } : {}),
    };
    void onSave(payload);
  };

  return (
    <form aria-label="Save vocabulary entry" onSubmit={handleSubmit}>
      <fieldset disabled={busy}>
        <legend>Save vocabulary</legend>

        {visibleError !== null && <div role="alert">{visibleError}</div>}

        <div>
          <label htmlFor="vocab-term">Term</label>
          <input
            id="vocab-term"
            name="term"
            type="text"
            required
            maxLength={MAX_VOCAB_TERM_LENGTH}
            value={term}
            onChange={(event) => setTerm(event.target.value)}
          />
          {normalizedPreview !== "" && (
            <p>
              Normalized: <output htmlFor="vocab-term">{normalizedPreview}</output>
            </p>
          )}
        </div>

        <div>
          <label htmlFor="vocab-context">Context</label>
          <textarea
            id="vocab-context"
            name="context"
            rows={2}
            maxLength={MAX_VOCAB_CONTEXT_LENGTH}
            value={context}
            onChange={(event) => setContext(event.target.value)}
          />
        </div>

        <div>
          <label htmlFor="vocab-language">Language (optional)</label>
          <input
            id="vocab-language"
            name="language"
            type="text"
            maxLength={MAX_VOCAB_LANGUAGE_LENGTH}
            value={language}
            onChange={(event) => setLanguage(event.target.value)}
          />
        </div>

        <div>
          <label htmlFor="vocab-note">Note (optional)</label>
          <textarea
            id="vocab-note"
            name="note"
            rows={3}
            maxLength={MAX_VOCAB_NOTE_LENGTH}
            value={note}
            onChange={(event) => setNote(event.target.value)}
          />
        </div>

        {defaultAiDefinition !== "" || aiDefinition !== "" ? (
          <div>
            <label htmlFor="vocab-ai-definition">AI definition (unverified)</label>
            <textarea
              id="vocab-ai-definition"
              name="aiDefinition"
              rows={3}
              maxLength={2000}
              value={aiDefinition}
              onChange={(event) => setAiDefinition(event.target.value)}
            />
          </div>
        ) : null}

        <div>
          <label htmlFor="vocab-status">Status</label>
          <select
            id="vocab-status"
            name="reviewStatus"
            value={reviewStatus}
            onChange={(event) => setReviewStatus(event.target.value as VocabReviewStatus)}
          >
            {VOCAB_REVIEW_STATUSES.map((status) => (
              <option key={status} value={status}>
                {status}
              </option>
            ))}
          </select>
        </div>

        <div>
          <button type="submit" disabled={busy || term.trim() === ""}>
            Save term
          </button>
          {onCancel && (
            <button type="button" onClick={onCancel}>
              Cancel
            </button>
          )}
        </div>
      </fieldset>
    </form>
  );
}
