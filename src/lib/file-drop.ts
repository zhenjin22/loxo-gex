/**
 * Folder support for drag-and-drop.
 *
 * A dropped directory arrives in `dataTransfer.files` as a single zero-byte
 * entry with no type — browsers never expand it. The only way to see inside is
 * the entries API, and the DataTransfer is invalidated the moment the drop
 * handler returns, so the entries must be read synchronously before any await.
 */

/** Read the dropped items into entries. Must run before the handler yields. */
export function entriesFromDrop(dataTransfer: DataTransfer): FileSystemEntry[] {
  const items = dataTransfer.items;
  if (!items?.length) return [];
  return Array.from(items)
    .map((item) => (item.kind === "file" ? item.webkitGetAsEntry() : null))
    .filter((entry): entry is FileSystemEntry => entry != null);
}

/** True if anything in the drop is a folder — for pickers that take one file. */
export function dropHasDirectory(dataTransfer: DataTransfer): boolean {
  return entriesFromDrop(dataTransfer).some((entry) => entry.isDirectory);
}

/** Walk one entry into files, recursing through subfolders. */
export async function filesFromEntry(entry: FileSystemEntry): Promise<File[]> {
  if (entry.isFile) {
    const file = await new Promise<File | null>((resolve) =>
      (entry as FileSystemFileEntry).file(resolve, () => resolve(null))
    );
    return file ? [file] : [];
  }

  if (entry.isDirectory) {
    const reader = (entry as FileSystemDirectoryEntry).createReader();
    const found: File[] = [];
    // readEntries returns at most ~100 per call and signals the end with an
    // empty batch — calling it once would silently truncate a large folder.
    for (;;) {
      const batch = await new Promise<FileSystemEntry[]>((resolve) =>
        reader.readEntries(resolve, () => resolve([]))
      );
      if (batch.length === 0) break;
      for (const child of batch) found.push(...(await filesFromEntry(child)));
    }
    return found;
  }

  return [];
}

/**
 * Every file in a drop, folders walked. Call it directly from the drop handler
 * — it reads the entries before its first await. Falls back to
 * `dataTransfer.files` where the entries API is unavailable.
 */
export function filesFromDrop(dataTransfer: DataTransfer): Promise<File[]> {
  const entries = entriesFromDrop(dataTransfer);
  if (entries.length === 0) {
    return Promise.resolve(Array.from(dataTransfer.files ?? []));
  }
  return Promise.all(entries.map(filesFromEntry)).then((groups) => groups.flat());
}
