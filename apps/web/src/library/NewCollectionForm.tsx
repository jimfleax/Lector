import { FolderPlus } from "lucide-react";
import { type FormEvent, useId, useState } from "react";
import { Button } from "../components/ui/button.js";
import { Input } from "../components/ui/input.js";

export interface NewCollectionFormProps {
  readonly busy: boolean;
  readonly onCreateCollection: (name: string) => Promise<unknown>;
}

export function NewCollectionForm({ busy, onCreateCollection }: NewCollectionFormProps) {
  const inputId = useId();
  const [name, setName] = useState("");

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const trimmed = name.trim();
    if (!trimmed) {
      return;
    }
    void onCreateCollection(trimmed).then((created) => {
      if (created) {
        setName("");
      }
    });
  };

  return (
    <form
      onSubmit={handleSubmit}
      className="flex w-full items-center gap-2 sm:w-auto sm:flex-nowrap"
    >
      <label htmlFor={inputId} className="sr-only">
        New collection name
      </label>
      <Input
        id={inputId}
        type="text"
        placeholder="New collection"
        value={name}
        disabled={busy}
        onChange={(event) => setName(event.target.value)}
        className="min-w-0 flex-1 sm:w-[200px] sm:flex-none"
      />
      <Button
        type="submit"
        variant="secondary"
        disabled={busy || name.trim() === ""}
        className="shrink-0 px-3 sm:px-4"
      >
        <FolderPlus className="size-4 shrink-0" strokeWidth={1.75} aria-hidden="true" />
        <span>
          Create<span className="sr-only sm:not-sr-only"> collection</span>
        </span>
      </Button>
    </form>
  );
}
