import type { TFunction } from "i18next";
import { I18nKey } from "#/i18n/declaration";

const BYTES_PER_MB = 1024 * 1024;
/** For one file, and for all attachments of a message together. */
const MAX_SIZE_MB = 3;
const MAX_FILE_SIZE = MAX_SIZE_MB * BYTES_PER_MB;
const MAX_TOTAL_SIZE = MAX_SIZE_MB * BYTES_PER_MB;

export interface FileValidationResult {
  isValid: boolean;
  /** Ready to show, in the user's language. */
  errorMessage?: string;
  oversizedFiles?: string[];
}

/**
 * Validates individual file sizes
 */
export function validateIndividualFileSizes(
  files: File[],
  t: TFunction,
): FileValidationResult {
  const oversizedFiles = files.filter((file) => file.size > MAX_FILE_SIZE);

  if (oversizedFiles.length > 0) {
    const fileNames = oversizedFiles.map((f) => f.name);
    return {
      isValid: false,
      errorMessage: t(I18nKey.CHAT_INTERFACE$ATTACHMENT_FILES_TOO_LARGE, {
        limit: MAX_SIZE_MB,
        files: fileNames.join(", "),
      }),
      oversizedFiles: fileNames,
    };
  }

  return { isValid: true };
}

/**
 * Validates total file size including existing files
 */
export function validateTotalFileSize(
  newFiles: File[],
  existingFiles: File[],
  t: TFunction,
): FileValidationResult {
  const currentTotalSize = existingFiles.reduce(
    (sum, file) => sum + file.size,
    0,
  );
  const newFilesSize = newFiles.reduce((sum, file) => sum + file.size, 0);
  const totalSize = currentTotalSize + newFilesSize;

  if (totalSize > MAX_TOTAL_SIZE) {
    return {
      isValid: false,
      errorMessage: t(I18nKey.CHAT_INTERFACE$ATTACHMENT_TOTAL_TOO_LARGE, {
        total: (totalSize / BYTES_PER_MB).toFixed(1),
        limit: MAX_SIZE_MB,
      }),
    };
  }

  return { isValid: true };
}

/**
 * Validates both individual and total file sizes
 */
export function validateFiles(
  newFiles: File[],
  existingFiles: File[],
  t: TFunction,
): FileValidationResult {
  // First check individual file sizes
  const individualValidation = validateIndividualFileSizes(newFiles, t);
  if (!individualValidation.isValid) {
    return individualValidation;
  }

  // Then check total size
  return validateTotalFileSize(newFiles, existingFiles, t);
}
