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
import { Badge } from "../components/ui/badge.js";
import { Button } from "../components/ui/button.js";
import { Input } from "../components/ui/input.js";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "../components/ui/select.js";
import { Textarea } from "../components/ui/textarea.js";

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
    <form aria-label="Save vocabulary entry" onSubmit={handleSubmit} className="w-full font-sans">
      <fieldset
        disabled={busy}
        className="m-0 flex flex-col gap-4 rounded-[16px] border-0 bg-[var(--surface-soft)] p-4 sm:gap-5 sm:rounded-[20px] sm:p-6"
      >
        <legend className="m-0 mb-1 font-serif text-[1.25rem] font-medium leading-[1.2] tracking-[-0.01em] text-[var(--foreground)] sm:text-[1.5rem]">
          Save vocabulary
        </legend>

        {visibleError !== null && (
          <div
            role="alert"
            className="rounded-[12px] bg-[var(--destructive-soft)] px-3.5 py-2.5 font-sans text-[0.875rem] text-[var(--destructive)]"
          >
            {visibleError}
          </div>
        )}

        <div className="flex flex-col gap-1.5">
          <label
            htmlFor="vocab-term"
            className="font-sans text-[0.8125rem] font-medium text-[var(--foreground)]"
          >
            Term
          </label>
          <Input
            id="vocab-term"
            name="term"
            type="text"
            required
            maxLength={MAX_VOCAB_TERM_LENGTH}
            value={term}
            onChange={(event) => setTerm(event.target.value)}
            className="bg-[var(--background)] font-serif text-[1.0625rem] dark:bg-[var(--background)]/60"
          />
          {normalizedPreview !== "" && (
            <p className="m-0 font-sans text-[0.75rem] text-[var(--muted-foreground)]">
              Normalized:{" "}
              <output htmlFor="vocab-term" className="font-medium text-[var(--foreground)]">
                {normalizedPreview}
              </output>
            </p>
          )}
        </div>

        <div className="flex flex-col gap-1.5">
          <label
            htmlFor="vocab-context"
            className="font-sans text-[0.8125rem] font-medium text-[var(--foreground)]"
          >
            Context
          </label>
          <Textarea
            id="vocab-context"
            name="context"
            rows={2}
            maxLength={MAX_VOCAB_CONTEXT_LENGTH}
            value={context}
            onChange={(event) => setContext(event.target.value)}
            className="bg-[var(--background)] dark:bg-[var(--background)]/60"
          />
        </div>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div className="flex flex-col gap-1.5">
            <label
              htmlFor="vocab-language"
              className="font-sans text-[0.8125rem] font-medium text-[var(--foreground)]"
            >
              Language (optional)
            </label>
            <Input
              id="vocab-language"
              name="language"
              type="text"
              maxLength={MAX_VOCAB_LANGUAGE_LENGTH}
              value={language}
              onChange={(event) => setLanguage(event.target.value)}
              className="bg-[var(--background)] dark:bg-[var(--background)]/60"
            />
          </div>

          <div className="flex flex-col gap-1.5">
            <label
              htmlFor="vocab-status"
              className="font-sans text-[0.8125rem] font-medium text-[var(--foreground)]"
            >
              Status
            </label>
            <Select
              name="reviewStatus"
              value={reviewStatus}
              disabled={busy}
              onValueChange={(value) => setReviewStatus(value as VocabReviewStatus)}
            >
              <SelectTrigger
                id="vocab-status"
                className="bg-[var(--background)] font-medium capitalize dark:bg-[var(--background)]/60"
              >
                <SelectValue>{reviewStatus}</SelectValue>
              </SelectTrigger>
              <SelectContent>
                {VOCAB_REVIEW_STATUSES.map((status) => (
                  <SelectItem key={status} value={status} className="capitalize">
                    {status}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        </div>

        <div className="flex flex-col gap-1.5">
          <div className="flex items-center justify-between gap-2">
            <label
              htmlFor="vocab-note"
              className="font-sans text-[0.8125rem] font-medium text-[var(--foreground)]"
            >
              Note (optional)
            </label>
            <span className="font-sans text-[0.75rem] tabular-nums text-[var(--muted-foreground)]">
              {note.length}/{MAX_VOCAB_NOTE_LENGTH}
            </span>
          </div>
          <Textarea
            id="vocab-note"
            name="note"
            rows={3}
            maxLength={MAX_VOCAB_NOTE_LENGTH}
            value={note}
            onChange={(event) => setNote(event.target.value)}
            className="bg-[var(--background)] dark:bg-[var(--background)]/60"
          />
        </div>

        {defaultAiDefinition !== "" || aiDefinition !== "" ? (
          <div className="flex flex-col gap-2 rounded-[14px] bg-[var(--background)]/75 p-3.5 dark:bg-[var(--background)]/45">
            <div className="flex items-center justify-between gap-2">
              <label
                htmlFor="vocab-ai-definition"
                className="font-sans text-[0.8125rem] font-medium text-[var(--foreground)]"
              >
                AI definition (unverified)
              </label>
              <Badge variant="warning">Unverified</Badge>
            </div>
            <Textarea
              id="vocab-ai-definition"
              name="aiDefinition"
              rows={3}
              maxLength={2000}
              value={aiDefinition}
              onChange={(event) => setAiDefinition(event.target.value)}
              className="bg-[var(--background)] dark:bg-[var(--background)]/60"
            />
          </div>
        ) : null}

        <div className="flex flex-wrap items-center gap-2.5 pt-1">
          <Button type="submit" variant="default" disabled={busy || term.trim() === ""}>
            Save term
          </Button>
          {onCancel && (
            <Button type="button" variant="ghost" onClick={onCancel}>
              Cancel
            </Button>
          )}
        </div>
      </fieldset>
    </form>
  );
}
