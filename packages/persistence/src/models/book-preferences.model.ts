import type { BookFormat, EpubLayoutPreference, ThemePreference } from "@lector/domain";
import mongoose, { Schema, type Model, type Types } from "mongoose";

export interface BookPreferencesDoc {
  _id: Types.ObjectId;
  ownerId: string;
  bookId: string;
  format: BookFormat;
  epubLayout?: EpubLayoutPreference;
  fontFamily?: string;
  fontSize?: number;
  lineHeight?: number;
  margins?: number;
  theme?: ThemePreference;
  pdfZoom?: number;
  pdfPageFit?: "width" | "page" | "custom";
  updatedAt: Date;
}

export const bookPreferencesSchema = new Schema<BookPreferencesDoc>(
  {
    ownerId: { type: String, required: true, maxlength: 128 },
    bookId: { type: String, required: true, maxlength: 128 },
    format: { type: String, enum: ["epub", "pdf", "txt", "html"], required: true },
    epubLayout: { type: String, enum: ["paginated", "scroll"] },
    fontFamily: { type: String, maxlength: 128 },
    fontSize: { type: Number, min: 1 },
    lineHeight: { type: Number, min: 0.1 },
    margins: { type: Number, min: 0 },
    theme: { type: String, enum: ["light", "dark", "system"] },
    pdfZoom: { type: Number, min: 0.1 },
    pdfPageFit: { type: String, enum: ["width", "page", "custom"] },
    updatedAt: { type: Date, required: true },
  },
  {
    collection: "book_preferences",
    timestamps: false,
  },
);

bookPreferencesSchema.index(
  { ownerId: 1, bookId: 1 },
  { unique: true, name: "uniq_book_prefs_owner_book" },
);

export const BookPreferencesModel: Model<BookPreferencesDoc> =
  (mongoose.models.BookPreferences as Model<BookPreferencesDoc> | undefined) ??
  mongoose.model<BookPreferencesDoc>("BookPreferences", bookPreferencesSchema);
