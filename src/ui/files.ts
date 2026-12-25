import { isTauri } from '../db/database';
/** Saves through the system dialog on desktop, as a download in the browser. Returns false if cancelled. */
export async function saveFile(name: string, text: string): Promise<boolean> {
  const ext = name.split('.').pop()!;
  if (isTauri()) {
    const [{ save }, { invoke }] = await Promise.all([import('@tauri-apps/plugin-dialog'), import('@tauri-apps/api/core')]);
    const path = await save({ defaultPath: name, filters: [{ name: ext.toUpperCase(), extensions: [ext] }] });
    if (!path) return false;
    await invoke('write_export', { path, contents: text }); return true;
  }
  const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([text])); a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 1000); return true;
}
