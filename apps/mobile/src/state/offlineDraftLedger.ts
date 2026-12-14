export async function draftLedger(id: string) {
  const { File, Paths } = await import("expo-file-system");
  return new File(Paths.document, `draft-sync-v1-${encodeURIComponent(id)}.json`);
}

export async function forgetDraftLedger(id: string) {
  const file = await draftLedger(id);
  if (file.exists) file.delete();
}
