import type { BookFormat, EpubLayoutPreference, ThemePreference } from "@lector/domain";
import mongoose, { Schema, type Model, type Types } from "mongoose";

export interface BookReadingSpeedDoc {
  emaWpm: number | null;
  recentWpms: number[];
  sampleCount: number;
  globalBaselineWpm: number | null;
  updatedAt: Date;
}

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
  readingSpeed?: BookReadingSpeedDoc | null;
  updatedAt: Date;
}

const bookReadingSpeedSchema = new Schema<BookReadingSpeedDoc>(
  {
    emaWpm: { type: Number, min: 60, max: 900, default: null },
    recentWpms: { type: [Number], default: [] },
    sampleCount: { type: Number, required: true, min: 0, default: 0 },
    globalBaselineWpm: { type: Number, min: 60, max: 900, default: null },
    updatedAt: { type: Date, required: true },
  },
  { _id: false },
);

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
    readingSpeed: { type: bookReadingSpeedSchema, default: undefined },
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
bookPreferencesSchema.index(
  { ownerId: 1, updatedAt: 1, bookId: 1 },
  { name: "idx_book_prefs_owner_updated_book_asc" },
);

export const BookPreferencesModel: Model<BookPreferencesDoc> =
  (mongoose.models.BookPreferences as Model<BookPreferencesDoc> | undefined) ??
  mongoose.model<BookPreferencesDoc>("BookPreferences", bookPreferencesSchema);
