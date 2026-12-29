import type { BookPreferencesRepository, BookPreferencesUpdatePatch } from "@lector/application";
import type { BookPreferencesRecord, PublicId } from "@lector/domain";
import { BookPreferencesModel, type BookPreferencesDoc } from "../models/index.js";
import { toBookPreferencesRecord } from "./library-mappers.js";

export class MongoBookPreferencesRepository implements BookPreferencesRepository {
  async findByBook(ownerId: PublicId, bookId: PublicId): Promise<BookPreferencesRecord | null> {
    const doc = await BookPreferencesModel.findOne({ ownerId, bookId })
      .lean<BookPreferencesDoc>()
      .exec();
    return doc === null ? null : toBookPreferencesRecord(doc);
  }

  async upsert(
    ownerId: PublicId,
    bookId: PublicId,
    patch: BookPreferencesUpdatePatch,
  ): Promise<BookPreferencesRecord> {
    const setFields: Record<string, unknown> = {
      format: patch.format,
      updatedAt: patch.updatedAt,
    };
    const unsetFields: Record<string, ""> = {};
    if (patch.epubLayout !== undefined) {
      setFields.epubLayout = patch.epubLayout;
    }
    if (patch.fontFamily !== undefined) {
      setFields.fontFamily = patch.fontFamily;
    }
    if (patch.fontSize !== undefined) {
      setFields.fontSize = patch.fontSize;
    }
    if (patch.lineHeight !== undefined) {
      setFields.lineHeight = patch.lineHeight;
    }
    if (patch.margins !== undefined) {
      setFields.margins = patch.margins;
    }
    if (patch.theme !== undefined) {
      setFields.theme = patch.theme;
    }
    if (patch.pdfZoom !== undefined) {
      setFields.pdfZoom = patch.pdfZoom;
    }
    if (patch.pdfPageFit !== undefined) {
      setFields.pdfPageFit = patch.pdfPageFit;
    }
    if (patch.readingSpeed === null) {
      unsetFields.readingSpeed = "";
    } else if (patch.readingSpeed !== undefined) {
      setFields.readingSpeed = {
        emaWpm: patch.readingSpeed.emaWpm,
        recentWpms: [...patch.readingSpeed.recentWpms],
        sampleCount: patch.readingSpeed.sampleCount,
        globalBaselineWpm: patch.readingSpeed.globalBaselineWpm,
        updatedAt: patch.readingSpeed.updatedAt,
      };
    }

    const updateDoc: Record<string, unknown> = {
      $set: setFields,
      $setOnInsert: { ownerId, bookId },
    };
    if (Object.keys(unsetFields).length > 0) {
      updateDoc.$unset = unsetFields;
    }

    const updated = await BookPreferencesModel.findOneAndUpdate({ ownerId, bookId }, updateDoc, {
      upsert: true,
      returnDocument: "after",
      runValidators: true,
    })
      .lean<BookPreferencesDoc>()
      .exec();
    if (updated === null) {
      throw new Error("Failed to upsert book preferences");
    }
    return toBookPreferencesRecord(updated);
  }

  async deleteByBook(ownerId: PublicId, bookId: PublicId): Promise<boolean> {
    const result = await BookPreferencesModel.deleteOne({ ownerId, bookId }).exec();
    return result.deletedCount > 0;
  }
}
